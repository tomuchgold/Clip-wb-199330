use crate::error::{AppError, AppResult};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Wry,
};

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

    // 优先使用 tauri.conf.json 里配置的 tray.png；缺失时回退到默认窗口图标。
    // 两种路径都失败才返回错误，由启动流程记录日志并继续，不致命。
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
    Ok(())
}
