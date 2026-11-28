use crate::error::AppResult;
use crate::state::AppState;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// 注册全局快捷键：Ctrl+Shift+V 切换捕获，Ctrl+Shift+N 打开创作窗口。
pub fn register(app: &AppHandle) -> AppResult<()> {
    let _ = app
        .global_shortcut()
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

    let _ = app
        .global_shortcut()
        .on_shortcut("Ctrl+Shift+N", |app: &AppHandle, _shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            if let Some(window) = app.get_webview_window("compose") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        });
    Ok(())
}
