use crate::error::AppResult;
use crate::platform::autostart;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn platform_open_main(app: AppHandle) -> AppResult<()> {
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        window.set_focus()?;
    }
    Ok(())
}

#[tauri::command]
pub fn platform_open_compose(app: AppHandle) -> AppResult<()> {
    if let Some(window) = app.get_webview_window("compose") {
        window.show()?;
        window.set_focus()?;
    }
    Ok(())
}

#[tauri::command]
pub fn platform_autostart_enable(app: AppHandle, enabled: bool) -> AppResult<()> {
    autostart::set_enabled(&app, enabled)
}

#[tauri::command]
pub fn platform_autostart_status(app: AppHandle) -> bool {
    autostart::is_enabled(&app)
}

#[tauri::command]
pub fn platform_quit(app: AppHandle) {
    app.exit(0);
}
