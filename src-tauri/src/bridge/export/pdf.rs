use super::html::HtmlExporter;
use super::{ExportContext, Exporter};
use crate::compose::types::{Block, Page};
use crate::error::AppResult;
use async_trait::async_trait;
use std::path::Path;

/// MVP：PDF 仅抽象接口，输出一份适合系统 WebView 打印的 HTML 源。
/// 后续可替换为 headless 方案，命令与前端调用方式不变。
pub struct PdfExporter;

#[async_trait]
impl Exporter for PdfExporter {
    fn name(&self) -> &'static str {
        "pdf"
    }

    async fn export(
        &self,
        page: &Page,
        blocks: &[Block],
        output: &Path,
        ctx: &ExportContext,
    ) -> AppResult<()> {
        let mut target = output.to_path_buf();
        if target.extension().and_then(|s| s.to_str()) == Some("pdf") {
            target.set_extension("html");
        }
        HtmlExporter.export(page, blocks, &target, ctx).await
    }
}
