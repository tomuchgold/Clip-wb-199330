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

    tokio::spawn(async move {
        let pause_rx = pause_rx;
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                _ = tokio::time::sleep(Duration::from_millis(400)) => {
                    if *pause_rx.borrow() {
                        continue;
                    }
                    if let Err(err) = service::capture_once(&app, &pool, &app_data_dir).await {
                        eprintln!("[capture] {err}");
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
