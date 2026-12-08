pub mod docx;
pub mod html;
pub mod pdf;
pub mod slideshow;

use crate::compose::types::{Block, Page};
use crate::error::AppResult;
use async_trait::async_trait;
use std::path::{Path, PathBuf};

/// 导出上下文：导出器读取图片资源时需要应用数据目录。
#[derive(Debug, Clone)]
pub struct ExportContext {
    pub app_data_dir: PathBuf,
}

#[async_trait]
pub trait Exporter: Send + Sync {
    fn name(&self) -> &'static str;
    async fn export(
        &self,
        page: &Page,
        blocks: &[Block],
        output: &Path,
        ctx: &ExportContext,
    ) -> AppResult<()>;
}
