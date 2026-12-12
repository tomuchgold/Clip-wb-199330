use crate::compose::types::Page;
use crate::error::AppResult;
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct SqlitePageRepository {
    pool: SqlitePool,
}

impl SqlitePageRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub trait PageRepository: Send + Sync {
    async fn list(&self) -> AppResult<Vec<Page>>;
    async fn get(&self, id: i64) -> AppResult<Option<Page>>;
    async fn create(&self, title: &str, now: i64) -> AppResult<Page>;
    async fn rename(&self, id: i64, title: &str, now: i64) -> AppResult<bool>;
    async fn delete(&self, id: i64) -> AppResult<bool>;
    async fn touch(&self, id: i64, now: i64) -> AppResult<()>;
}

const COLUMNS: &str = "id, title, sort_order, created_at, updated_at";

impl PageRepository for SqlitePageRepository {
    async fn list(&self) -> AppResult<Vec<Page>> {
        Ok(sqlx::query_as::<_, Page>(&format!(
            "SELECT {COLUMNS} FROM pages ORDER BY updated_at DESC, id DESC"
        ))
        .fetch_all(&self.pool)
        .await?)
    }

    async fn get(&self, id: i64) -> AppResult<Option<Page>> {
        Ok(
            sqlx::query_as::<_, Page>(&format!("SELECT {COLUMNS} FROM pages WHERE id = ?"))
                .bind(id)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    async fn create(&self, title: &str, now: i64) -> AppResult<Page> {
        Ok(sqlx::query_as::<_, Page>(&format!(
            "INSERT INTO pages(title, sort_order, created_at, updated_at) \
             VALUES (?, 0, ?, ?) RETURNING {COLUMNS}"
        ))
        .bind(title)
        .bind(now)
        .bind(now)
        .fetch_one(&self.pool)
        .await?)
    }

    async fn rename(&self, id: i64, title: &str, now: i64) -> AppResult<bool> {
        let rows = sqlx::query("UPDATE pages SET title = ?, updated_at = ? WHERE id = ?")
            .bind(title)
            .bind(now)
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn delete(&self, id: i64) -> AppResult<bool> {
        let rows = sqlx::query("DELETE FROM pages WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn touch(&self, id: i64, now: i64) -> AppResult<()> {
        sqlx::query("UPDATE pages SET updated_at = ? WHERE id = ?")
            .bind(now)
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
