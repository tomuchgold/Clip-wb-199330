#![allow(async_fn_in_trait)]

pub mod ai;
pub mod bridge;
pub mod capture;
pub mod commands;
pub mod compose;
pub mod db;
pub mod diagnostics;
pub mod error;
pub mod events;
pub mod library;
pub mod license;
pub mod media;
pub mod online_license;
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
        // 像微信/QQ 一样常驻托盘：点窗口 X 不退出进程，只隐藏窗口，
        // 剪贴板捕获继续在后台运行；真正退出走托盘菜单的“退出 clip19933027884”。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            use diagnostics::log;

            log("步骤: 解析 app_data_dir");
            let data_dir = app.path().app_data_dir()?;
            log(format!(
                "步骤: 初始化数据库 {:?}",
                data_dir.join("clipcraft.sqlite")
            ));
            let pool =
                tauri::async_runtime::block_on(db::init_pool(&data_dir.join("clipcraft.sqlite")))?;
            log("步骤: 数据库完成");

            // 旧版本背景图写的是相对路径，前端同步渲染解析不到；启动时升级为绝对路径。
            match tauri::async_runtime::block_on(db::migrate_legacy_background_paths(
                &pool, &data_dir,
            )) {
                Ok(n) if n > 0 => log(format!("步骤: 升级历史背景图路径 {n} 条")),
                Ok(_) => {}
                Err(err) => log(format!("警告: 背景图路径升级失败（非致命）: {err}")),
            }

            // 原料始终持久化保存在本机数据库，启动时绝不清空。
            // 已永久移除"关闭开关则启动时清空历史原料"的逻辑——那是不可逆破坏，
            // 且正是"重开后只剩最后一条"的根因（开关被写成 false 后每次启动清空）。
            // "重启丢原料"另一根因是 library_list 缺 pinnedOnly 反序列化失败，
            // 已在 library::types 加 serde(default) 修复。
            // 顺手纠正旧版本可能残留的 library.persistRaw=false，避免误导。
            {
                use crate::db::settings_repo::SettingsRepository;
                let settings_repo =
                    crate::db::settings_repo::SqliteSettingsRepository::new(pool.clone());
                if let Ok(Some(_)) =
                    tauri::async_runtime::block_on(settings_repo.get("library.persistRaw"))
                {
                    if let Err(err) = tauri::async_runtime::block_on(
                        settings_repo.set("library.persistRaw", "true"),
                    ) {
                        log(format!("警告: 纠正残留设置失败（非致命）: {err}"));
                    }
                }
            }

            // 允许前端通过 convertFileSrc 显示素材库/页面中的本地图片。
            if let Err(err) = app.asset_protocol_scope().allow_directory(&data_dir, true) {
                log(format!("警告: asset scope 设置失败（非致命）: {err}"));
            }
            app.manage(AppState {
                pool,
                app_data_dir: data_dir,
                capture: Mutex::new(None),
            });
            log("步骤: AppState 就绪");

            // 默认自动开启剪贴板捕获（内部异步执行，失败只记日志，不阻塞启动）。
            capture::service::boot(app.handle());
            log("步骤: 剪贴板捕获启动已排程");

            // 托盘与快捷键为增强能力，失败也不应导致闪退。
            if let Err(err) = platform::tray::setup(app.handle()) {
                log(format!("警告: 托盘初始化失败（非致命）: {err}"));
            } else {
                log("步骤: 托盘就绪");
                // 托盘建立后主动刷新一次图标，消除与异步 boot 的竞态。
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(state) = handle.try_state::<AppState>() {
                        if let Ok(current) = capture::service::status(state.inner()).await {
                            platform::tray::set_state(current.running, current.paused);
                        }
                    }
                });
            }
            if let Err(err) = platform::shortcut::register(app.handle()) {
                log(format!("警告: 全局快捷键注册失败（非致命）: {err}"));
            } else {
                log("步骤: 快捷键就绪");
            }

            log("步骤: setup 完成");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::capture::capture_start,
            commands::capture::capture_stop,
            commands::capture::capture_pause,
            commands::capture::capture_status,
            commands::capture::capture_once,
            commands::capture::capture_probe,
            commands::capture::capture_diagnostics,
            commands::library::library_list,
            commands::library::library_pin,
            commands::library::library_delete,
            commands::library::library_delete_many,
            commands::library::library_clear,
            commands::library::library_drag_begin,
            commands::library::library_drag_cancel,
            commands::library::library_drag_take,
            commands::compose::page_list,
            commands::compose::notes_search,
            commands::compose::used_item_ids,
            commands::compose::page_create,
            commands::compose::page_rename,
            commands::compose::page_delete,
            commands::compose::block_list,
            commands::compose::block_create,
            commands::compose::block_update_text,
            commands::compose::block_set_free_layout,
            commands::compose::block_delete,
            commands::compose::block_merge,
            commands::compose::block_reorder,
            commands::bridge::bridge_insert_item_as_block,
            commands::bridge::bridge_insert_item_at,
            commands::bridge::bridge_insert_items_in_order,
            commands::bridge::bridge_paste_clipboard_as_block,
            commands::bridge::bridge_crop_block_image,
            commands::bridge::bridge_save_block_image,
            commands::assets::asset_read_data_url,
            commands::assets::asset_store_file,
            commands::assets::asset_store_background,
            commands::bridge::bridge_insert_media,
            commands::bridge::bridge_import_html,
            commands::bridge::bridge_export_html,
            commands::bridge::bridge_export_all_html,
            commands::bridge::bridge_export_pdf,
            commands::bridge::bridge_export_docx,
            commands::bridge::bridge_export_slideshow_tool,
            commands::bridge::bridge_copy_page_to_clipboard,
            commands::bridge::bridge_copy_page_as_rich_text,
            commands::platform::platform_open_main,
            commands::platform::platform_open_monitor,
            commands::platform::platform_hide_monitor,
            commands::platform::platform_toggle_monitor_ontop,
            commands::platform::platform_autostart_enable,
            commands::platform::platform_autostart_status,
            commands::platform::platform_quit,
            commands::platform::platform_app_info,
            commands::platform::platform_open_url,
            commands::license::license_status,
            commands::license::license_activate,
            commands::online_license::license_status_v2,
            commands::online_license::online_config_get,
            commands::online_license::online_config_set,
            commands::online_license::online_test,
            commands::online_license::online_register,
            commands::online_license::online_login,
            commands::online_license::online_activate,
            commands::online_license::online_logout,
            commands::settings::settings_get,
            commands::settings::settings_set,
            ai::ai_chat,
        ])
        .run(tauri::generate_context!())
        .expect("clip19933027884 启动失败");
}
