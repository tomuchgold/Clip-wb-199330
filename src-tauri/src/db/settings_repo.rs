use crate::error::AppResult;
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct SqliteSettingsRepository {
    pool: SqlitePool,
}

impl SqliteSettingsRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> AppResult<Option<String>>;
    async fn set(&self, key: &str, value: &str) -> AppResult<()>;
    async fn get_bool(&self, key: &str, default: bool) -> AppResult<bool>;
    async fn set_bool(&self, key: &str, value: bool) -> AppResult<()>;
}

impl SettingsRepository for SqliteSettingsRepository {
    async fn get(&self, key: &str) -> AppResult<Option<String>> {
        Ok(
            sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key = ?")
                .bind(key)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    async fn set(&self, key: &str, value: &str) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        )
        .bind(key)
        .bind(value)
        .bind(crate::db::now_ms())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn get_bool(&self, key: &str, default: bool) -> AppResult<bool> {
        match self.get(key).await? {
            Some(v) => Ok(v == "true"),
            None => Ok(default),
        }
    }

    async fn set_bool(&self, key: &str, value: bool) -> AppResult<()> {
        self.set(key, if value { "true" } else { "false" }).await
    }
}
