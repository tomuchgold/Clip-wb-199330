#![allow(async_fn_in_trait)]

pub mod bridge;
pub mod capture;
pub mod commands;
pub mod compose;
pub mod db;
pub mod error;
pub mod events;
pub mod library;
pub mod media;
pub mod platform;
pub mod state;

use state::AppState;
use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;
use tokio::sync::Mutex;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let pool = tauri::async_runtime::block_on(db::init_pool(&data_dir.join("clipcraft.sqlite")))?;
            // 允许前端通过 convertFileSrc 显示素材库/页面中的本地图片。
            app.asset_protocol_scope().allow_directory(&data_dir, true)?;
            app.manage(AppState {
                pool,
                app_data_dir: data_dir,
                capture: Mutex::new(None),
            });
            // 默认自动开启剪贴板捕获（状态由 settings 持久化），确保安装后即刻接通系统剪贴板。
            capture::service::boot(app.handle(), &*app.state::<AppState>())?;
            platform::tray::setup(app.handle())?;
            platform::shortcut::register(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::capture::capture_start,
            commands::capture::capture_stop,
            commands::capture::capture_pause,
            commands::capture::capture_status,
            commands::capture::capture_once,
            commands::library::library_list,
            commands::library::library_pin,
            commands::library::library_delete,
            commands::library::library_clear,
            commands::compose::page_list,
            commands::compose::page_create,
            commands::compose::page_rename,
            commands::compose::page_delete,
            commands::compose::block_list,
            commands::compose::block_create,
            commands::compose::block_update_text,
            commands::compose::block_delete,
            commands::compose::block_reorder,
            commands::bridge::bridge_insert_item_as_block,
            commands::bridge::bridge_export_html,
            commands::bridge::bridge_export_pdf,
            commands::bridge::bridge_copy_page_to_clipboard,
            commands::platform::platform_open_main,
            commands::platform::platform_open_compose,
            commands::platform::platform_autostart_enable,
            commands::platform::platform_autostart_status,
            commands::platform::platform_quit,
            commands::platform::platform_app_info,
            commands::settings::settings_get,
            commands::settings::settings_set,
        ])
        .run(tauri::generate_context!())
        .expect("clip199 启动失败");
}
