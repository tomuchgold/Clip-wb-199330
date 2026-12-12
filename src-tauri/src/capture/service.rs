use super::{dedup, filter, images, types::*};
use crate::db::{
    clipboard_repo::{ClipboardRepository, SqliteClipboardRepository},
    library_repo::{LibraryRepository, SqliteLibraryRepository},
    now_ms,
    settings_repo::{SettingsRepository, SqliteSettingsRepository},
};
use crate::error::{AppError, AppResult};
use crate::events::{
    CaptureStatePayload, ClipboardCapturedPayload, CAPTURE_STATE_CHANGED, CLIPBOARD_CAPTURED,
    LIBRARY_CHANGED,
};
use crate::library::types::LibraryItem;
use crate::state::AppState;
use std::{io::Cursor, path::Path};
use tauri::{AppHandle, Emitter, Manager};

const DEDUP_WINDOW_KEY: &str = "capture.dedupWindowMs";
const ENABLED_KEY: &str = "capture.enabled";

/// 从系统剪贴板读取一次内容，经去重/过滤后写入素材库。
pub async fn capture_once(
    app: &AppHandle,
    pool: &sqlx::SqlitePool,
    app_data_dir: &Path,
) -> AppResult<Option<LibraryItem>> {
    let now = now_ms();
    // arboard 句柄不是 Send，限定在代码块内，避免跨越 await。
    let (content, fingerprint) = {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
        read_clipboard(&mut clipboard, now)?
    };
    let Some(content) = content else {
        return Ok(None);
    };

    let settings = SqliteSettingsRepository::new(pool.clone());
    let window_ms: i64 = settings
        .get(DEDUP_WINDOW_KEY)
        .await?
        .and_then(|v| v.parse().ok())
        .unwrap_or(1500);

    let clip_repo = SqliteClipboardRepository::new(pool.clone());
    let library_repo = SqliteLibraryRepository::new(pool.clone());

    if dedup::should_skip_duplicate(now, now, window_ms) {
        if let Some(existing_id) = clip_repo
            .find_recent_by_hash(&content.content_hash, now - window_ms)
            .await?
        {
            if let Some(mut item) = library_repo.get(existing_id).await? {
                // 事件里的 image_path 必须是绝对路径，否则前端 convertFileSrc 拿相对路径
                // 生成的 URL 指不到文件，缩略图就永远加载不出来。
                item.image_path =
                    crate::db::absolute_asset(app_data_dir, item.image_path.as_deref());
                // 重复命中说明内容已入库，同样推进指纹，避免后续重复解码。
                if let Some(fp) = fingerprint {
                    super::diagnostics::mark_processed(fp);
                }
                app.emit(
                    CLIPBOARD_CAPTURED,
                    ClipboardCapturedPayload {
                        item: item.clone(),
                        duplicate: true,
                    },
                )?;
                return Ok(Some(item));
            }
        }
    }

    let image_path = match &content.image_bytes {
        Some(bytes) => Some(images::save_library_image(app_data_dir, bytes).await?),
        None => None,
    };
    let id = clip_repo
        .insert_captured(&content, image_path.as_deref())
        .await?;
    let mut item = library_repo
        .get(id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("clipboard_item #{id}")))?;
    // 与 library_list 命令保持一致：推送给前端的必须是绝对路径。
    item.image_path = crate::db::absolute_asset(app_data_dir, item.image_path.as_deref());

    // 完整链路成功后再确认指纹；若上面任何一步失败，下一轮会重试。
    if let Some(fp) = fingerprint {
        super::diagnostics::mark_processed(fp);
    }

    app.emit(
        CLIPBOARD_CAPTURED,
        ClipboardCapturedPayload {
            item: item.clone(),
            duplicate: false,
        },
    )?;
    app.emit(LIBRARY_CHANGED, ())?;
    Ok(Some(item))
}

fn read_clipboard(
    clipboard: &mut arboard::Clipboard,
    now: i64,
) -> AppResult<(
    Option<CapturedContent>,
    Option<super::diagnostics::RawFingerprint>,
)> {
    if let Ok(text) = clipboard.get_text() {
        if filter::text_ok(&text) {
            let bytes = text.as_bytes();
            let fp = super::diagnostics::RawFingerprint::text(bytes);
            // 快速指纹：先看原始字节是否变化，避免对未变化的文本重复哈希/入库。
            if super::diagnostics::is_unchanged(&fp) {
                super::diagnostics::note_skip();
                return Ok((None, None));
            }
            let byte_size = bytes.len() as i64;
            let content_hash = dedup::hash_parts(&[b"text", bytes]);
            return Ok((
                Some(CapturedContent {
                    kind: CapturedKind::Text,
                    content_text: Some(text),
                    content_html: None,
                    image_bytes: None,
                    mime: Some("text/plain".to_string()),
                    byte_size,
                    content_hash,
                    source_app: None,
                    captured_at: now,
                }),
                Some(fp),
            ));
        }
    }

    if let Ok(image) = clipboard.get_image() {
        let raw = image.bytes.as_ref();
        // 关键优化：在对原始像素做任何解码/PNG 重编码之前，先用 arboard 返回的
        // 原始字节算指纹。大图常驻剪贴板时，这一步替代了每 400ms 一次的
        // 解码 + PNG 编码 + SHA-256，显著降低了 CPU 占用。
        let fp = super::diagnostics::RawFingerprint::image(raw);
        if super::diagnostics::is_unchanged(&fp) {
            super::diagnostics::note_skip();
            return Ok((None, None));
        }
        let rgba = image::DynamicImage::ImageRgba8(
            image::RgbaImage::from_raw(image.width as u32, image.height as u32, raw.to_vec())
                .ok_or_else(|| AppError::Clipboard("剪贴板图片尺寸无效".into()))?,
        );
        let mut png = Vec::new();
        rgba.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)?;
        if filter::image_ok(&png)? {
            return Ok((
                Some(CapturedContent {
                    kind: CapturedKind::Image,
                    content_text: None,
                    content_html: None,
                    image_bytes: Some(png.clone()),
                    mime: Some("image/png".to_string()),
                    byte_size: png.len() as i64,
                    content_hash: dedup::hash_parts(&[b"image", &png]),
                    source_app: None,
                    captured_at: now,
                }),
                Some(fp),
            ));
        }
    }
    Ok((None, None))
}

pub async fn status(state: &AppState) -> AppResult<CaptureStatePayload> {
    let guard = state.capture.lock().await;
    let running = guard.is_some();
    let paused = guard.as_ref().map(|c| *c.pause.borrow()).unwrap_or(false);
    drop(guard);
    // 诊断的 alive 以实际 controller 存在为准，避免探针/停止后状态残留。
    super::diagnostics::set_alive(running);
    Ok(CaptureStatePayload::new(running, paused))
}

/// 应用启动时调用：按持久化的开关设置决定是否自动开启捕获。
/// 默认开启，确保用户安装后剪贴板即刻接通，无需手动点“开启捕获”。
///
/// 采用异步 spawn 而非在 setup 同步上下文里多次 block_on，避免 Windows 上
/// 因嵌套 block_on 引发的启动期潜在阻塞/异常。任何错误都被吞掉并记日志，
/// 绝不向外传播导致启动失败。
pub fn boot(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::diagnostics::log("[capture] boot: 读取捕获开关设置");
        // 从 AppHandle 重新取状态，不把 State 引用跨越 await。
        let Some(state) = handle.try_state::<AppState>() else {
            crate::diagnostics::log("[capture] boot: 无法获取 AppState，跳过自动启动");
            return;
        };
        let pool = state.pool.clone();
        let app_data_dir = state.app_data_dir.clone();

        let enabled = match SqliteSettingsRepository::new(pool.clone())
            .get_bool(ENABLED_KEY, true)
            .await
        {
            Ok(value) => value,
            Err(err) => {
                crate::diagnostics::log(format!("[capture] boot: 读取设置失败，默认开启: {err}"));
                true
            }
        };

        if enabled {
            let mut guard = state.capture.lock().await;
            if guard.is_none() {
                *guard = Some(super::watcher::spawn(
                    handle.clone(),
                    pool.clone(),
                    app_data_dir.clone(),
                ));
                crate::diagnostics::log("[capture] boot: 捕获已自动启动");
            }
        } else {
            crate::diagnostics::log("[capture] boot: 设置为关闭，跳过自动启动");
        }
        drop(state);
        crate::platform::tray::set_state(enabled, false);
        let payload = CaptureStatePayload::new(enabled, false);
        let _ = handle.emit(CAPTURE_STATE_CHANGED, &payload);
    });
}

pub async fn start(app: &AppHandle, state: &AppState) -> AppResult<CaptureStatePayload> {
    let mut guard = state.capture.lock().await;
    if guard.is_none() {
        *guard = Some(super::watcher::spawn(
            app.clone(),
            state.pool.clone(),
            state.app_data_dir.clone(),
        ));
    }
    drop(guard);
    SqliteSettingsRepository::new(state.pool.clone())
        .set_bool(ENABLED_KEY, true)
        .await?;
    crate::platform::tray::set_state(true, false);
    let payload = CaptureStatePayload::new(true, false);
    app.emit(CAPTURE_STATE_CHANGED, &payload)?;
    Ok(payload)
}

pub async fn stop(app: &AppHandle, state: &AppState) -> AppResult<CaptureStatePayload> {
    let mut guard = state.capture.lock().await;
    if let Some(controller) = guard.take() {
        let _ = controller.stop.send(());
    }
    drop(guard);
    SqliteSettingsRepository::new(state.pool.clone())
        .set_bool(ENABLED_KEY, false)
        .await?;
    super::diagnostics::set_alive(false);
    crate::platform::tray::set_state(false, false);
    let payload = CaptureStatePayload::new(false, false);
    app.emit(CAPTURE_STATE_CHANGED, &payload)?;
    Ok(payload)
}

pub async fn set_paused(
    app: &AppHandle,
    state: &AppState,
    paused: bool,
) -> AppResult<CaptureStatePayload> {
    let guard = state.capture.lock().await;
    if let Some(controller) = guard.as_ref() {
        let _ = controller.pause.send(paused);
    }
    let running = guard.is_some();
    let effective_paused = running && paused;
    let payload = CaptureStatePayload::new(running, effective_paused);
    drop(guard);
    crate::platform::tray::set_state(running, effective_paused);
    app.emit(CAPTURE_STATE_CHANGED, &payload)?;
    Ok(payload)
}
