use crate::error::AppResult;
use crate::state::AppState;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// 注册全局快捷键：
/// - Ctrl+Shift+V 暂停 / 恢复捕获
/// - Ctrl+Shift+N 显示 / 隐藏主窗口（单窗口编辑器）
pub fn register(app: &AppHandle) -> AppResult<()> {
    let _ =
        app.global_shortcut()
            .on_shortcut("Ctrl+Shift+V", |app: &AppHandle, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let Some(state) = handle.try_state::<AppState>() else {
                        return;
                    };
                    if let Ok(current) = crate::capture::service::status(state.inner()).await {
                        if !current.running {
                            let _ = crate::capture::service::start(&handle, state.inner()).await;
                        } else {
                            let _ = crate::capture::service::set_paused(
                                &handle,
                                state.inner(),
                                !current.paused,
                            )
                            .await;
                        }
                    }
                });
            });

    let _ =
        app.global_shortcut()
            .on_shortcut("Ctrl+Shift+N", |app: &AppHandle, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                if let Some(window) = app.get_webview_window("main") {
                    if window.is_visible().unwrap_or(false) {
                        let _ = window.hide();
                    } else {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            });
    Ok(())
}
