use super::block_rules;
use super::types::{Block, BlockType, NewBlock, Page};
use crate::db::block_repo::{BlockRepository, SqliteBlockRepository};
use crate::db::block_source_repo::{BlockSourceRepository, NewBlockSource, SqliteBlockSourceRepository};
use crate::db::page_repo::{PageRepository, SqlitePageRepository};
use crate::db::now_ms;
use crate::error::{AppError, AppResult};

#[derive(Clone)]
pub struct ComposeService {
    pages: SqlitePageRepository,
    blocks: SqliteBlockRepository,
    sources: SqliteBlockSourceRepository,
}

impl ComposeService {
    pub fn new(pool: sqlx::SqlitePool) -> Self {
        Self {
            pages: SqlitePageRepository::new(pool.clone()),
            blocks: SqliteBlockRepository::new(pool.clone()),
            sources: SqliteBlockSourceRepository::new(pool),
        }
    }

    // ---- Page ----

    pub async fn list_pages(&self) -> AppResult<Vec<Page>> {
        self.pages.list().await
    }

    pub async fn get_page(&self, id: i64) -> AppResult<Page> {
        self.pages
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("页面 #{id}")))
    }

    pub async fn create_page(&self, title: &str) -> AppResult<Page> {
        let title = if title.trim().is_empty() {
            "未命名页面"
        } else {
            title
        };
        self.pages.create(title, now_ms()).await
    }

    pub async fn rename_page(&self, id: i64, title: &str) -> AppResult<()> {
        if title.trim().is_empty() {
            return Err(AppError::Invalid("页面标题不能为空".into()));
        }
        if !self.pages.rename(id, title, now_ms()).await? {
            return Err(AppError::NotFound(format!("页面 #{id}")));
        }
        Ok(())
    }

    pub async fn delete_page(&self, id: i64) -> AppResult<()> {
        if !self.pages.delete(id).await? {
            return Err(AppError::NotFound(format!("页面 #{id}")));
        }
        Ok(())
    }

    // ---- Block ----

    pub async fn list_blocks(&self, page_id: i64) -> AppResult<Vec<Block>> {
        self.get_page(page_id).await?;
        self.blocks.list_by_page(page_id).await
    }

    pub async fn create_block(
        &self,
        page_id: i64,
        kind: BlockType,
        content_text: Option<String>,
        image_path: Option<String>,
    ) -> AppResult<Block> {
        self.get_page(page_id).await?;
        block_rules::validate(kind, content_text.as_deref(), image_path.as_deref())?;
        let new = NewBlock {
            page_id,
            kind,
            content_text,
            image_path,
            sort_key: self.blocks.next_sort_key(page_id).await?,
        };
        let block = self.blocks.insert(&new, now_ms()).await?;
        self.pages.touch(page_id, now_ms()).await?;
        Ok(block)
    }

    pub async fn update_block_text(&self, id: i64, text: &str) -> AppResult<()> {
        if text.trim().is_empty() {
            return Err(AppError::Invalid("文本块内容不能为空".into()));
        }
        let block = self
            .blocks
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{id}")))?;
        if block.kind != BlockType::Text {
            return Err(AppError::Invalid("只有文本块可以编辑文字".into()));
        }
        if !self.blocks.update_text(id, text, now_ms()).await? {
            return Err(AppError::NotFound(format!("块 #{id}")));
        }
        self.pages.touch(block.page_id, now_ms()).await?;
        Ok(())
    }

    pub async fn delete_block(&self, id: i64) -> AppResult<()> {
        let block = self
            .blocks
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{id}")))?;
        if !self.blocks.delete(id).await? {
            return Err(AppError::NotFound(format!("块 #{id}")));
        }
        self.pages.touch(block.page_id, now_ms()).await?;
        Ok(())
    }

    /// 记录素材溯源；由 compose 持有，bridge 只通过 compose API 调用。
    pub async fn record_block_source(&self, source: NewBlockSource) -> AppResult<()> {
        self.sources.insert(&source, now_ms()).await
    }

    /// 把指定块移动到目标位置，其余块保持原排序键，仅移动块取相邻中点。
    pub async fn reorder_block(&self, page_id: i64, block_id: i64, new_index: usize) -> AppResult<Vec<Block>> {
        self.get_page(page_id).await?;
        let mut blocks = self.blocks.list_by_page(page_id).await?;
        let old_index = blocks
            .iter()
            .position(|b| b.id == block_id)
            .ok_or_else(|| AppError::NotFound(format!("块 #{block_id}")))?;

        let moved = blocks.remove(old_index);
        let target = new_index.min(blocks.len());
        blocks.insert(target, moved);

        let final_index = target;
        let prev = final_index.checked_sub(1).map(|i| blocks[i].sort_key);
        let next = blocks.get(final_index + 1).map(|b| b.sort_key);
        let key = match (prev, next) {
            (Some(a), Some(b)) => (a + b) / 2.0,
            (Some(a), None) => a + 1000.0,
            (None, Some(b)) => b - 1000.0,
            (None, None) => 1000.0,
        };
        self.blocks.update_sort_keys(&[(block_id, key)]).await?;
        self.pages.touch(page_id, now_ms()).await?;
        self.blocks.list_by_page(page_id).await
    }
}
