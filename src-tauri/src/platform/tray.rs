use crate::error::{AppError, AppResult};
use std::sync::{Mutex, OnceLock};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Wry,
};

// 三张状态图标在编译期嵌入，避免运行时依赖外部文件路径。
static ICON_RUNNING: &[u8] = include_bytes!("../../icons/tray-running.png");
static ICON_PAUSED: &[u8] = include_bytes!("../../icons/tray-paused.png");
static ICON_STOPPED: &[u8] = include_bytes!("../../icons/tray-stopped.png");

// 全局托盘句柄，供捕获状态变化时切换图标。
static TRAY: OnceLock<Mutex<Option<TrayIcon<Wry>>>> = OnceLock::new();

fn tray_slot() -> &'static Mutex<Option<TrayIcon<Wry>>> {
    TRAY.get_or_init(|| Mutex::new(None))
}

/// 按捕获运行状态切换托盘图标与提示文字。失败仅记录日志，绝不致命。
pub fn set_state(running: bool, paused: bool) {
    let bytes: &[u8] = if !running {
        ICON_STOPPED
    } else if paused {
        ICON_PAUSED
    } else {
        ICON_RUNNING
    };
    let tooltip = if !running {
        "clip199 · 捕获未开启"
    } else if paused {
        "clip199 · 已暂停"
    } else {
        "clip199 · 捕获中"
    };

    let icon = match Image::from_bytes(bytes) {
        Ok(i) => i,
        Err(e) => {
            crate::diagnostics::log(format!("[tray] 图标解码失败: {e}"));
            return;
        }
    };

    let slot = tray_slot();
    let guard = match slot.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    if let Some(tray) = guard.as_ref() {
        if let Err(e) = tray.set_icon(Some(icon)) {
            crate::diagnostics::log(format!("[tray] 图标切换失败: {e}"));
        }
        if let Err(e) = tray.set_tooltip(Some(tooltip)) {
            crate::diagnostics::log(format!("[tray] 提示切换失败: {e}"));
        }
    }
    // tray 尚未建立时静默跳过，setup 完成后会用初始状态刷新。
}

pub fn setup(app: &AppHandle) -> AppResult<()> {
    let open_main = MenuItem::with_id(app, "open_main", "打开素材库", true, None::<&str>)?;
    let hide_main = MenuItem::with_id(app, "hide_main", "隐藏素材库窗口", true, None::<&str>)?;
    let open_compose = MenuItem::with_id(app, "open_compose", "打开创作窗口", true, None::<&str>)?;
    let toggle_capture =
        MenuItem::with_id(app, "toggle_capture", "暂停 / 恢复捕获", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出 clip199", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open_main,
            &hide_main,
            &open_compose,
            &separator,
            &toggle_capture,
            &quit,
        ],
    )?;

    // 初始图标用运行中样式；后续由捕获状态变化驱动切换。
    let icon = Image::from_bytes(ICON_RUNNING)
        .map_err(|e| AppError::Invalid(format!("托盘图标解码失败: {e}")))?;

    let tray = TrayIconBuilder::<Wry>::new()
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("clip199")
        .on_menu_event(|app: &AppHandle, event| match event.id().as_ref() {
            "open_main" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "hide_main" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "open_compose" => {
                if let Some(window) = app.get_webview_window("compose") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "toggle_capture" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(state) = handle.try_state::<crate::state::AppState>() {
                        if let Ok(current) = crate::capture::service::status(state.inner()).await {
                            let _ = crate::capture::service::set_paused(
                                &handle,
                                state.inner(),
                                !current.paused,
                            )
                            .await;
                        }
                    }
                });
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray: &TrayIcon<Wry>, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                // 像微信一样：左键点击托盘图标在显示/隐藏之间切换。
                if let Some(window) = tray.app_handle().get_webview_window("main") {
                    let visible = window.is_visible().unwrap_or(false);
                    if visible {
                        let _ = window.hide();
                    } else {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
        })
        .build(app)?;

    if let Ok(mut guard) = tray_slot().lock() {
        *guard = Some(tray);
    }
    Ok(())
}
