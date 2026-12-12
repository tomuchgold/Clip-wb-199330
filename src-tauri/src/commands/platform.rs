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

/// 用系统默认浏览器打开外部链接（如官网）。
#[tauri::command]
pub fn platform_open_url(url: String) -> AppResult<()> {
    // 仅允许 http/https，避免误传本地路径或危险协议
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(crate::error::AppError::Invalid(
            "只允许打开 http/https 链接".to_string(),
        ));
    }
    // 用系统默认浏览器打开（不依赖额外 Tauri feature）
    #[cfg(target_os = "windows")]
    std::process::Command::new("cmd")
        .args(["/C", "start", "", &url])
        .spawn()?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg(&url).spawn()?;
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    std::process::Command::new("xdg-open").arg(&url).spawn()?;
    Ok(())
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
