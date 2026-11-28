use crate::capture::types::CaptureController;
use std::path::PathBuf;
use tokio::sync::Mutex;

/// 应用共享状态：连接由 db 层创建，捕获任务句柄由 capture 层管理。
pub struct AppState {
    pub pool: sqlx::SqlitePool,
    pub app_data_dir: PathBuf,
    pub capture: Mutex<Option<CaptureController>>,
}
