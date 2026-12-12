use crate::error::{AppError, AppResult};
use crate::state::AppState;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::path::{Path, PathBuf};
use tauri::State;

/// 图片块源文件 → data URL。
///
/// 走 IPC 而不是把 asset:// 直接塞进 <img>，是为了让画布"干净"：
/// 跨协议资源画进 canvas 会污染画布，`toDataURL()` 直接抛 SecurityError。
#[tauri::command]
pub async fn asset_read_data_url(path: String, state: State<'_, AppState>) -> AppResult<String> {
    let candidate = PathBuf::from(&path);
    let full = if candidate.is_absolute() {
        candidate
    } else {
        state.app_data_dir.join(candidate)
    };
    if !full.exists() {
        return Err(AppError::NotFound(format!("图片文件 {}", full.display())));
    }
    let ext = full
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "image/png",
    };
    let bytes = tokio::fs::read(&full).await?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

/// 把图片复制进 assets/backgrounds/，返回相对路径。
/// 供文字块背景图使用：value 里只存短路径，避免把 base64 塞进 Markdown 造成卡顿。
#[tauri::command]
pub async fn asset_store_background(
    source_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err(AppError::NotFound(format!("图片 {}", source_path)));
    }
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let ext = if ext.is_empty() {
        "png".to_string()
    } else {
        ext
    };
    let relative = format!("assets/backgrounds/{}.{}", uuid::Uuid::new_v4(), ext);
    let target = state.app_data_dir.join(&relative);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::copy(src, &target).await?;
    // 返回绝对路径：前端 markdownToHtmlMapped 是同步渲染，拿不到异步的命令结果来拼
    // app_data_dir；用相对路径交给 convertFileSrc 会解析到进程工作目录，背景图不显示。
    // 库内其它图片路径同样以绝对路径保存，保持一致。
    Ok(target.to_string_lossy().replace('\\', "/"))
}

/// 把一个媒体文件（图片/音频）复制进应用数据目录，返回可持久化的相对路径。
#[tauri::command]
pub async fn asset_store_file(
    source_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err(AppError::NotFound(format!("文件 {}", source_path)));
    }
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext.is_empty() {
        return Err(AppError::Invalid("文件缺少扩展名".into()));
    }
    let relative = format!("assets/media/{}.{}", uuid::Uuid::new_v4(), ext);
    let target = state.app_data_dir.join(&relative);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::copy(src, &target).await?;
    Ok(relative.replace('\\', "/"))
}
