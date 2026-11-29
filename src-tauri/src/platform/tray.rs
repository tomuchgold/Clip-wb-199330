use crate::error::{AppError, AppResult};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Wry,
};

pub fn setup(app: &AppHandle) -> AppResult<()> {
    let open_main = MenuItem::with_id(app, "open_main", "打开素材库", true, None::<&str>)?;
    let open_compose = MenuItem::with_id(app, "open_compose", "打开创作窗口", true, None::<&str>)?;
    let toggle_capture =
        MenuItem::with_id(app, "toggle_capture", "暂停 / 恢复捕获", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出 clip199", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&open_main, &open_compose, &separator, &toggle_capture, &quit],
    )?;

    // 用窗口图标；缺失时返回错误，由启动流程记录日志并继续，不致命。
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| AppError::Invalid("应用图标缺失".into()))?;

    TrayIconBuilder::<Wry>::new()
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
                if let Some(window) = tray.app_handle().get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;
    Ok(())
}
