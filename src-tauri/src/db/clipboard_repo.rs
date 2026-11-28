use crate::capture::types::CapturedContent;
use crate::error::AppResult;
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct SqliteClipboardRepository {
    pool: SqlitePool,
}

impl SqliteClipboardRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub trait ClipboardRepository: Send + Sync {
    async fn insert_captured(
        &self,
        item: &CapturedContent,
        image_path: Option<&str>,
    ) -> AppResult<i64>;
    async fn find_recent_by_hash(&self, hash: &str, since_ms: i64) -> AppResult<Option<i64>>;
}

impl ClipboardRepository for SqliteClipboardRepository {
    async fn insert_captured(
        &self,
        item: &CapturedContent,
        image_path: Option<&str>,
    ) -> AppResult<i64> {
        let id = sqlx::query_scalar::<_, i64>(
            "INSERT INTO clipboard_items
             (kind, content_text, content_html, image_path, mime, byte_size,
              content_hash, source_app, is_pinned, captured_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
             RETURNING id",
        )
        .bind(item.kind.as_str())
        .bind(&item.content_text)
        .bind(&item.content_html)
        .bind(image_path)
        .bind(&item.mime)
        .bind(item.byte_size)
        .bind(&item.content_hash)
        .bind(&item.source_app)
        .bind(item.captured_at)
        .fetch_one(&self.pool)
        .await?;
        Ok(id)
    }

    async fn find_recent_by_hash(&self, hash: &str, since_ms: i64) -> AppResult<Option<i64>> {
        Ok(sqlx::query_scalar::<_, i64>(
            "SELECT id FROM clipboard_items
             WHERE content_hash = ? AND captured_at >= ? AND deleted_at IS NULL
             ORDER BY captured_at DESC LIMIT 1",
        )
        .bind(hash)
        .bind(since_ms)
        .fetch_optional(&self.pool)
        .await?)
    }
}
