use super::service;
use super::types::CaptureController;
use sqlx::SqlitePool;
use std::{path::PathBuf, time::Duration};
use tauri::AppHandle;
use tokio::sync::{oneshot, watch};

/// 后台轮询剪贴板，不持有任何业务窗口概念。
pub fn spawn(app: AppHandle, pool: SqlitePool, app_data_dir: PathBuf) -> CaptureController {
    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    let (pause_tx, pause_rx) = watch::channel(false);

    // 线程一启动就标记为 alive，前端据此确认捕获任务真的在跑。
    super::diagnostics::set_alive(true);
    tokio::spawn(async move {
        let pause_rx = pause_rx;
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                _ = tokio::time::sleep(Duration::from_millis(400)) => {
                    if *pause_rx.borrow() {
                        continue;
                    }
                    super::diagnostics::record_read();
                    match service::capture_once(&app, &pool, &app_data_dir).await {
                        Ok(Some(item)) => {
                            super::diagnostics::record_capture(item.kind.as_str());
                            super::diagnostics::clear_error();
                        }
                        Ok(None) => {
                            // 空剪贴板或重复内容，属于正常情况，不算错误。
                        }
                        Err(err) => {
                            let msg = err.to_string();
                            // "empty"/"剪贴板为空" 是常态，不记为错误，避免误导用户。
                            if !msg.contains("empty") && !msg.contains("为空") {
                                super::diagnostics::record_error(msg.clone());
                                eprintln!("[capture] {msg}");
                                crate::diagnostics::log(format!("[capture] 读取失败: {msg}"));
                            }
                        }
                    }
                }
            }
        }
    });

    CaptureController {
        stop: stop_tx,
        pause: pause_tx,
    }
}
