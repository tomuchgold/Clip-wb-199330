use super::export::html::HtmlExporter;
use super::export::pdf::PdfExporter;
use super::export::{ExportContext, Exporter};
use crate::compose::service::ComposeService;
use crate::compose::types::{Block, BlockType, Page};
use crate::db::block_source_repo::NewBlockSource;
use crate::error::{AppError, AppResult};
use crate::library::service::LibraryService;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// 唯一连接 library 与 compose 的模块；同时承担序列化导出。
#[derive(Clone)]
pub struct BridgeService {
    library: LibraryService,
    compose: ComposeService,
    app_data_dir: PathBuf,
}

impl BridgeService {
    pub fn new(pool: sqlx::SqlitePool, app_data_dir: PathBuf) -> Self {
        Self {
            library: LibraryService::new(pool.clone()),
            compose: ComposeService::new(pool),
            app_data_dir,
        }
    }

    fn ctx(&self) -> ExportContext {
        ExportContext {
            app_data_dir: self.app_data_dir.clone(),
        }
    }

    pub async fn page(&self, page_id: i64) -> AppResult<Page> {
        self.compose.get_page(page_id).await
    }

    pub async fn list_blocks(&self, page_id: i64) -> AppResult<Vec<Block>> {
        self.compose.list_blocks(page_id).await
    }

    /// 素材快照 -> 独立块，并记录溯源。清理素材库不会影响已插入的块。
    pub async fn insert_item_as_block(&self, item_id: i64, page_id: i64) -> AppResult<Block> {
        let item = self.library.get(item_id).await?;
        self.compose.get_page(page_id).await?;

        let (kind, content_text, image_path) = match item.kind {
            crate::library::types::ItemKind::Image => {
                let relative = item.image_path.as_deref().ok_or_else(|| {
                    AppError::Invalid("图片素材缺少资源文件".into())
                })?;
                (
                    BlockType::Image,
                    None,
                    Some(self.copy_block_image(relative).await?),
                )
            }
            crate::library::types::ItemKind::Text | crate::library::types::ItemKind::Html => {
                let text = item
                    .content_text
                    .clone()
                    .or_else(|| item.content_html.clone())
                    .ok_or_else(|| AppError::Invalid("素材没有可插入的文本".into()))?;
                (BlockType::Text, Some(text), None)
            }
        };

        let block = self
            .compose
            .create_block(page_id, kind, content_text, image_path)
            .await?;

        self.compose
            .record_block_source(NewBlockSource {
                block_id: block.id,
                clipboard_item_id: Some(item.id),
                source_kind: item.kind.as_str().to_string(),
                source_hash: item.content_hash.clone(),
                source_captured_at: item.captured_at,
            })
            .await?;
        Ok(block)
    }

    async fn copy_block_image(&self, relative: &str) -> AppResult<String> {
        let source = self.app_data_dir.join(relative);
        let bytes = tokio::fs::read(&source).await?;
        let target_relative = format!("assets/blocks/{}.png", Uuid::new_v4());
        let target = self.app_data_dir.join(&target_relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&target, bytes).await?;
        Ok(target_relative.replace('\\', "/"))
    }

    pub async fn export_html(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        HtmlExporter
            .export(&page, &blocks, output, &self.ctx())
            .await?;
        Ok(output.to_string_lossy().to_string())
    }

    pub async fn export_pdf(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        PdfExporter
            .export(&page, &blocks, output, &self.ctx())
            .await?;
        let mut target = output.to_path_buf();
        if target.extension().and_then(|s| s.to_str()) == Some("pdf") {
            target.set_extension("html");
        }
        Ok(target.to_string_lossy().to_string())
    }

    pub async fn copy_page_to_clipboard(&self, page_id: i64) -> AppResult<()> {
        let blocks = self.list_blocks(page_id).await?;
        let text = blocks
            .iter()
            .filter(|b| b.kind == BlockType::Text)
            .filter_map(|b| b.content_text.as_deref())
            .collect::<Vec<_>>()
            .join("\n\n");
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
        clipboard
            .set_text(text)
            .map_err(|e| AppError::Clipboard(e.to_string()))?;
        Ok(())
    }
}
