use super::block_rules;
use super::types::{Block, BlockType, NewBlock, NoteSearchHit, Page};
use crate::db::block_repo::{BlockRepository, SqliteBlockRepository};
use crate::db::block_source_repo::{
    BlockSourceRepository, NewBlockSource, SqliteBlockSourceRepository,
};
use crate::db::now_ms;
use crate::db::page_repo::{PageRepository, SqlitePageRepository};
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

    pub async fn get_block(&self, id: i64) -> AppResult<Option<Block>> {
        self.blocks.get(id).await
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

    /// 更新图片块的图片路径（用于裁剪后替换图片）。
    /// 允许图片块与带图片的图文块。
    pub async fn update_block_image(&self, id: i64, image_path: &str) -> AppResult<()> {
        let block = self
            .blocks
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{id}")))?;
        let has_image = block
            .image_path
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_image {
            return Err(AppError::Invalid("该块没有可替换的图片".into()));
        }
        if !self
            .blocks
            .update_image_path(id, image_path, now_ms())
            .await?
        {
            return Err(AppError::NotFound(format!("块 #{id}")));
        }
        self.pages.touch(block.page_id, now_ms()).await?;
        Ok(())
    }

    /// 把带图片的块设为自由排版（绝对坐标 + 宽度 + 层级），或回到流式。
    pub async fn update_free_layout(
        &self,
        id: i64,
        free: bool,
        x: f64,
        y: f64,
        w: f64,
        z: i64,
    ) -> AppResult<()> {
        let block = self
            .blocks
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{id}")))?;
        let has_image = block
            .image_path
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_image {
            return Err(AppError::Invalid("只有带图片的块可以自由排版".into()));
        }
        if !self
            .blocks
            .update_free_layout(
                id,
                free,
                x.max(0.0),
                y.max(0.0),
                w.max(0.0),
                z.clamp(-50, 50),
                now_ms(),
            )
            .await?
        {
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

    /// 把多个块合并成一个图文块。
    /// 文本拼接保留；图片不再变成占位符，而是真实附到合并块上（首张），
    /// 多余图片作为独立图片块紧随其后，避免丢失。分隔线忽略。
    pub async fn merge_blocks(&self, page_id: i64, ids: &[i64]) -> AppResult<Block> {
        self.get_page(page_id).await?;
        if ids.len() < 2 {
            return Err(AppError::Invalid("请至少选择两个块".into()));
        }

        let mut blocks = Vec::new();
        for id in ids {
            let block = self
                .blocks
                .get(*id)
                .await?
                .ok_or_else(|| AppError::NotFound(format!("块 #{id}")))?;
            if block.page_id != page_id {
                return Err(AppError::Invalid("只能合并同一页面内的块".into()));
            }
            blocks.push(block);
        }
        blocks.sort_by(|a, b| {
            a.sort_key
                .partial_cmp(&b.sort_key)
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        let sort_key = blocks[0].sort_key;
        let mut parts: Vec<String> = Vec::new();
        let mut images: Vec<String> = Vec::new();
        for block in &blocks {
            match block.kind {
                BlockType::Text => {
                    if let Some(text) = &block.content_text {
                        if !text.trim().is_empty() {
                            parts.push(text.clone());
                        }
                    }
                    if let Some(img) = &block.image_path {
                        images.push(img.clone());
                    }
                }
                BlockType::Image => {
                    if let Some(img) = &block.image_path {
                        images.push(img.clone());
                    }
                }
                BlockType::Divider => {}
            }
        }
        if parts.is_empty() && images.is_empty() {
            return Err(AppError::Invalid("所选块没有可合并的内容".into()));
        }

        for block in &blocks {
            self.blocks.delete(block.id).await?;
        }

        // 主块：有文字则用文本块（可带首张图片），否则用图片块
        let first_image = images.first().cloned();
        let (kind, content_text) = if parts.is_empty() {
            (BlockType::Image, None)
        } else {
            (BlockType::Text, Some(parts.join("\n")))
        };
        let new = NewBlock {
            page_id,
            kind,
            content_text,
            image_path: first_image,
            sort_key,
        };
        let merged = self.blocks.insert(&new, now_ms()).await?;

        // 多余图片：作为独立图片块依次放在合并块之后
        let mut next_key = sort_key;
        for img in images.iter().skip(1) {
            next_key += 0.5;
            let extra = NewBlock {
                page_id,
                kind: BlockType::Image,
                content_text: None,
                image_path: Some(img.clone()),
                sort_key: next_key,
            };
            self.blocks.insert(&extra, now_ms()).await?;
        }

        self.pages.touch(page_id, now_ms()).await?;
        Ok(merged)
    }

    /// 记录素材溯源；由 compose 持有，bridge 只通过 compose API 调用。
    pub async fn record_block_source(&self, source: NewBlockSource) -> AppResult<()> {
        self.sources.insert(&source, now_ms()).await
    }

    /// 已被插入为块的素材 id（用于原料流显示"已用"标记）。
    pub async fn used_item_ids(&self) -> AppResult<Vec<i64>> {
        self.sources.used_item_ids().await
    }

    /// 把指定块移动到目标位置，其余块保持原排序键，仅移动块取相邻中点。
    pub async fn reorder_block(
        &self,
        page_id: i64,
        block_id: i64,
        new_index: usize,
    ) -> AppResult<Vec<Block>> {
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

    /// 全局搜索所有笔记（页面标题 + 所有文本块正文），大小写不敏感。
    /// 命中处生成一段上下文片段并给出命中偏移，供前端高亮与跳转。
    pub async fn search_notes(&self, query: &str, limit: usize) -> AppResult<Vec<NoteSearchHit>> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let q_lower = q.to_lowercase();
        let mut hits: Vec<NoteSearchHit> = Vec::new();

        for page in self.pages.list().await? {
            // 标题命中
            if let Some((snippet, start)) = make_snippet(&page.title, &q_lower) {
                hits.push(NoteSearchHit {
                    page_id: page.id,
                    page_title: page.title.clone(),
                    block_id: 0,
                    kind: "title".into(),
                    snippet,
                    match_start: start,
                    match_len: q.chars().count(),
                });
            }
            // 正文块命中
            for block in self.blocks.list_by_page(page.id).await? {
                let text = match block.content_text.as_deref() {
                    Some(t) if !t.trim().is_empty() => t,
                    _ => continue,
                };
                // 去掉块首指令行（@bg / @align），避免纯样式行干扰搜索展示
                let clean: String = text
                    .lines()
                    .filter(|l| {
                        let t = l.trim();
                        !(t.starts_with("@bg ") || t.starts_with("@align "))
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                if let Some((snippet, start)) = make_snippet(&clean, &q_lower) {
                    hits.push(NoteSearchHit {
                        page_id: page.id,
                        page_title: page.title.clone(),
                        block_id: block.id,
                        kind: "block".into(),
                        snippet,
                        match_start: start,
                        match_len: q.chars().count(),
                    });
                }
                if hits.len() >= limit {
                    break;
                }
            }
            if hits.len() >= limit {
                break;
            }
        }
        Ok(hits)
    }
}

/// 在文本里查找查询词（大小写不敏感），返回 (带上下文的片段, 命中在片段中的字符偏移)。
/// 片段按字符（非字节）截取，兼容中文；命中词前最多留 24 字、后最多留 46 字。
fn make_snippet(text: &str, q_lower: &str) -> Option<(String, usize)> {
    let lower = text.to_lowercase();
    let q = q_lower.to_lowercase();
    let pos = lower.find(&q)?;
    let q_lower = q.as_str();
    // 字节位置换算成字符位置
    let char_pos = text[..pos].chars().count();
    let chars: Vec<char> = text.chars().collect();
    let before = 24usize;
    let after = 46usize;
    let start = char_pos.saturating_sub(before);
    let end = (char_pos + q_lower.chars().count() + after).min(chars.len());
    let mut snippet: String = chars[start..end].iter().collect();
    if start > 0 {
        snippet.insert_str(0, "…");
    }
    if end < chars.len() {
        snippet.push('…');
    }
    let prefix = if start > 0 { 1 } else { 0 };
    Some((snippet, char_pos - start + prefix))
}

#[cfg(test)]
mod note_search_tests {
    use super::*;

    #[test]
    fn snippet_highlights_and_trims_context() {
        let text = "前面这段正文特别长用于撑开上下文窗口好让截断生效abcdefghij这里才是 catchnovel 关键词后面跟着一大堆无关内容也要被适当截掉以免片段太长影响阅读体验。";
        let (snip, at) = make_snippet(text, "catchnovel").unwrap();
        assert!(snip.contains("catchnovel"), "{snip}");
        assert!(snip.contains("…"), "应有省略号: {snip}");
        // 命中位置指向的词正确
        let chars: Vec<char> = snip.chars().collect();
        let got: String = chars[at..at + "catchnovel".len()].iter().collect();
        assert_eq!(got, "catchnovel");
    }

    #[test]
    fn snippet_is_case_insensitive() {
        let (s1, _) = make_snippet("Hello WORLD example", "world").unwrap();
        let (s2, _) = make_snippet("你好 世界 WORLD", "WORLD").unwrap();
        assert!(s1.contains("WORLD"));
        assert!(s2.contains("WORLD"));
    }

    #[test]
    fn snippet_none_when_absent() {
        assert!(make_snippet("没有任何匹配", "xyz").is_none());
    }
}
