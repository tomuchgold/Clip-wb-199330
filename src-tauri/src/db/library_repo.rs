use crate::error::AppResult;
use crate::library::types::{LibraryItem, LibraryQuery};
use sqlx::{sqlite::Sqlite, QueryBuilder, SqlitePool};

#[derive(Clone)]
pub struct SqliteLibraryRepository {
    pool: SqlitePool,
}

impl SqliteLibraryRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

pub trait LibraryRepository: Send + Sync {
    async fn list(&self, query: &LibraryQuery) -> AppResult<Vec<LibraryItem>>;
    async fn get(&self, id: i64) -> AppResult<Option<LibraryItem>>;
    async fn get_many(&self, ids: &[i64]) -> AppResult<Vec<LibraryItem>>;
    async fn set_pin(&self, id: i64, pinned: bool) -> AppResult<bool>;
    async fn soft_delete(&self, id: i64) -> AppResult<bool>;
    async fn soft_delete_many(&self, ids: &[i64]) -> AppResult<u64>;
    async fn delete_all(&self) -> AppResult<u64>;
}

impl LibraryRepository for SqliteLibraryRepository {
    async fn list(&self, query: &LibraryQuery) -> AppResult<Vec<LibraryItem>> {
        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT id, kind, content_text, content_html, image_path, mime, byte_size, \
             content_hash, source_app, is_pinned, captured_at, deleted_at \
             FROM clipboard_items WHERE deleted_at IS NULL",
        );
        if let Some(text) = &query.text {
            if !text.trim().is_empty() {
                let pattern = format!("%{}%", text.trim());
                qb.push(" AND (content_text LIKE ")
                    .push_bind(pattern.clone());
                qb.push(" OR content_html LIKE ").push_bind(pattern.clone());
                qb.push(" OR source_app LIKE ").push_bind(pattern);
                qb.push(")");
            }
        }
        if let Some(kind) = &query.kind {
            qb.push(" AND kind = ").push_bind(kind.as_str());
        }
        if query.pinned_only {
            qb.push(" AND is_pinned = 1");
        }
        qb.push(" ORDER BY is_pinned DESC, captured_at DESC LIMIT ")
            .push_bind(query.limit.unwrap_or(200));
        qb.push(" OFFSET ").push_bind(query.offset.unwrap_or(0));

        Ok(qb
            .build_query_as::<LibraryItem>()
            .fetch_all(&self.pool)
            .await?)
    }

    async fn get(&self, id: i64) -> AppResult<Option<LibraryItem>> {
        Ok(sqlx::query_as::<_, LibraryItem>(
            "SELECT id, kind, content_text, content_html, image_path, mime, byte_size, \
             content_hash, source_app, is_pinned, captured_at, deleted_at \
             FROM clipboard_items WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?)
    }

    async fn get_many(&self, ids: &[i64]) -> AppResult<Vec<LibraryItem>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT id, kind, content_text, content_html, image_path, mime, byte_size, \
             content_hash, source_app, is_pinned, captured_at, deleted_at \
             FROM clipboard_items WHERE id IN (",
        );
        let mut separated = qb.separated(", ");
        for id in ids {
            separated.push_bind(*id);
        }
        separated.push_unseparated(")");
        Ok(qb
            .build_query_as::<LibraryItem>()
            .fetch_all(&self.pool)
            .await?)
    }

    async fn set_pin(&self, id: i64, pinned: bool) -> AppResult<bool> {
        let rows = sqlx::query("UPDATE clipboard_items SET is_pinned = ? WHERE id = ?")
            .bind(pinned)
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn soft_delete(&self, id: i64) -> AppResult<bool> {
        let rows = sqlx::query("UPDATE clipboard_items SET deleted_at = ? WHERE id = ?")
            .bind(crate::db::now_ms())
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        Ok(rows > 0)
    }

    async fn soft_delete_many(&self, ids: &[i64]) -> AppResult<u64> {
        if ids.is_empty() {
            return Ok(0);
        }
        let now = crate::db::now_ms();
        let mut qb = QueryBuilder::<Sqlite>::new("UPDATE clipboard_items SET deleted_at = ");
        qb.push_bind(now)
            .push(" WHERE deleted_at IS NULL AND id IN (");
        {
            let mut separated = qb.separated(", ");
            for id in ids {
                separated.push_bind(*id);
            }
        }
        qb.push(")");
        Ok(qb.build().execute(&self.pool).await?.rows_affected())
    }

    async fn delete_all(&self) -> AppResult<u64> {
        Ok(
            sqlx::query("UPDATE clipboard_items SET deleted_at = ? WHERE deleted_at IS NULL")
                .bind(crate::db::now_ms())
                .execute(&self.pool)
                .await?
                .rows_affected(),
        )
    }
}
