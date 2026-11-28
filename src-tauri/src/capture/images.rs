use crate::error::AppResult;
use std::path::Path;
use uuid::Uuid;

/// 把图片字节写入素材库资产目录，返回相对于 app_data_dir 的路径。
pub async fn save_library_image(app_data_dir: &Path, png_bytes: &[u8]) -> AppResult<String> {
    let relative = format!("assets/library/{}.png", Uuid::new_v4());
    let target = app_data_dir.join(&relative);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::write(&target, png_bytes).await?;
    Ok(relative.replace('\\', "/"))
}
