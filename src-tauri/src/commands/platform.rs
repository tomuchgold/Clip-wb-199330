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

/// 返回对外展示的应用名与版本号，供界面显示。
#[tauri::command]
pub fn platform_app_info(app: AppHandle) -> serde_json::Value {
    let info = app.package_info();
    let name = info.name.to_string();
    serde_json::json!({
        "name": name,
        "productName": name,
        "version": info.version.to_string(),
    })
}
