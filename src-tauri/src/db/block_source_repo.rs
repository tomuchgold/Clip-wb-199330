use crate::compose::types::BlockSource;
use crate::error::AppResult;
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct SqliteBlockSourceRepository {
    pool: SqlitePool,
}

impl SqliteBlockSourceRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub struct NewBlockSource {
    pub block_id: i64,
    pub clipboard_item_id: Option<i64>,
    pub source_kind: String,
    pub source_hash: String,
    pub source_captured_at: i64,
}

pub trait BlockSourceRepository: Send + Sync {
    async fn insert(&self, source: &NewBlockSource, now: i64) -> AppResult<()>;
    async fn list_for_block(&self, block_id: i64) -> AppResult<Vec<BlockSource>>;
    /// 返回所有已被插入为块（溯源引用）的素材 id，去重。
    async fn used_item_ids(&self) -> AppResult<Vec<i64>>;
}

impl BlockSourceRepository for SqliteBlockSourceRepository {
    async fn insert(&self, source: &NewBlockSource, now: i64) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO block_sources
             (block_id, clipboard_item_id, source_kind, source_hash, source_captured_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(source.block_id)
        .bind(source.clipboard_item_id)
        .bind(&source.source_kind)
        .bind(&source.source_hash)
        .bind(source.source_captured_at)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn list_for_block(&self, block_id: i64) -> AppResult<Vec<BlockSource>> {
        Ok(sqlx::query_as::<_, BlockSource>(
            "SELECT id, block_id, clipboard_item_id, source_kind, source_hash, \
             source_captured_at, created_at FROM block_sources WHERE block_id = ?",
        )
        .bind(block_id)
        .fetch_all(&self.pool)
        .await?)
    }

    async fn used_item_ids(&self) -> AppResult<Vec<i64>> {
        Ok(sqlx::query_scalar::<_, i64>(
            "SELECT DISTINCT clipboard_item_id FROM block_sources \
             WHERE clipboard_item_id IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?)
    }
}
