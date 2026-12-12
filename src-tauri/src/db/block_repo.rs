use crate::compose::types::{Block, NewBlock};
use crate::error::AppResult;
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct SqliteBlockRepository {
    pool: SqlitePool,
}

impl SqliteBlockRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub trait BlockRepository: Send + Sync {
    async fn list_by_page(&self, page_id: i64) -> AppResult<Vec<Block>>;
    async fn get(&self, id: i64) -> AppResult<Option<Block>>;
    async fn insert(&self, new: &NewBlock, now: i64) -> AppResult<Block>;
    async fn update_text(&self, id: i64, text: &str, now: i64) -> AppResult<bool>;
    async fn update_image_path(&self, id: i64, image_path: &str, now: i64) -> AppResult<bool>;
    /// 设置图片自由排版坐标 / 宽度 / 层级；free=false 时回到流式
    async fn update_free_layout(
        &self,
        id: i64,
        free: bool,
        x: f64,
        y: f64,
        w: f64,
        z: i64,
        now: i64,
    ) -> AppResult<bool>;
    async fn delete(&self, id: i64) -> AppResult<bool>;
    async fn update_sort_keys(&self, updates: &[(i64, f64)]) -> AppResult<()>;
    async fn next_sort_key(&self, page_id: i64) -> AppResult<f64>;
}

const COLUMNS: &str =
    "id, page_id, type AS kind, content_text, image_path, sort_key, free_layer, pos_x, pos_y, pos_w, pos_z, created_at, updated_at";

impl BlockRepository for SqliteBlockRepository {
    async fn list_by_page(&self, page_id: i64) -> AppResult<Vec<Block>> {
        Ok(sqlx::query_as::<_, Block>(&format!(
            "SELECT {COLUMNS} FROM blocks WHERE page_id = ? ORDER BY sort_key ASC, id ASC"
        ))
        .bind(page_id)
        .fetch_all(&self.pool)
        .await?)
    }

    async fn get(&self, id: i64) -> AppResult<Option<Block>> {
        Ok(
            sqlx::query_as::<_, Block>(&format!("SELECT {COLUMNS} FROM blocks WHERE id = ?"))
                .bind(id)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    async fn insert(&self, new: &NewBlock, now: i64) -> AppResult<Block> {
        Ok(sqlx::query_as::<_, Block>(&format!(
            "INSERT INTO blocks(page_id, type, content_text, image_path, sort_key, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING {COLUMNS}"
        ))
        .bind(new.page_id)
        .bind(new.kind.as_str())
        .bind(&new.content_text)
        .bind(&new.image_path)
        .bind(new.sort_key)
        .bind(now)
        .bind(now)
        .fetch_one(&self.pool)
        .await?)
    }

    async fn update_text(&self, id: i64, text: &str, now: i64) -> AppResult<bool> {
        let rows = sqlx::query("UPDATE blocks SET content_text = ?, updated_at = ? WHERE id = ?")
            .bind(text)
            .bind(now)
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn update_image_path(&self, id: i64, image_path: &str, now: i64) -> AppResult<bool> {
        let rows = sqlx::query("UPDATE blocks SET image_path = ?, updated_at = ? WHERE id = ?")
            .bind(image_path)
            .bind(now)
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn update_free_layout(
        &self,
        id: i64,
        free: bool,
        x: f64,
        y: f64,
        w: f64,
        z: i64,
        now: i64,
    ) -> AppResult<bool> {
        let rows = sqlx::query(
            "UPDATE blocks SET free_layer = ?, pos_x = ?, pos_y = ?, pos_w = ?, pos_z = ?, updated_at = ? WHERE id = ?",
        )
        .bind(if free { 1_i64 } else { 0_i64 })
        .bind(x)
        .bind(y)
        .bind(w)
        .bind(z)
        .bind(now)
        .bind(id)
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(rows > 0)
    }

    async fn delete(&self, id: i64) -> AppResult<bool> {
        let rows = sqlx::query("DELETE FROM blocks WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn update_sort_keys(&self, updates: &[(i64, f64)]) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        for (id, key) in updates {
            sqlx::query("UPDATE blocks SET sort_key = ?, updated_at = ? WHERE id = ?")
                .bind(key)
                .bind(crate::db::now_ms())
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn next_sort_key(&self, page_id: i64) -> AppResult<f64> {
        let max: Option<f64> =
            sqlx::query_scalar("SELECT MAX(sort_key) FROM blocks WHERE page_id = ?")
                .bind(page_id)
                .fetch_one(&self.pool)
                .await?;
        Ok(max.unwrap_or(0.0) + 1000.0)
    }
}
