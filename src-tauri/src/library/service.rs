use crate::db::library_repo::{LibraryRepository, SqliteLibraryRepository};
use crate::error::{AppError, AppResult};
use crate::library::types::{LibraryItem, LibraryQuery};

#[derive(Clone)]
pub struct LibraryService {
    repo: SqliteLibraryRepository,
}

impl LibraryService {
    pub fn new(pool: sqlx::SqlitePool) -> Self {
        Self {
            repo: SqliteLibraryRepository::new(pool),
        }
    }

    pub async fn list(&self, query: &LibraryQuery) -> AppResult<Vec<LibraryItem>> {
        self.repo.list(query).await
    }

    pub async fn get(&self, id: i64) -> AppResult<LibraryItem> {
        self.repo
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("素材 #{id}")))
    }

    pub async fn get_many(&self, ids: &[i64]) -> AppResult<Vec<LibraryItem>> {
        self.repo.get_many(ids).await
    }

    pub async fn set_pin(&self, id: i64, pinned: bool) -> AppResult<()> {
        if !self.repo.set_pin(id, pinned).await? {
            return Err(AppError::NotFound(format!("素材 #{id}")));
        }
        Ok(())
    }

    pub async fn delete(&self, id: i64) -> AppResult<()> {
        if !self.repo.soft_delete(id).await? {
            return Err(AppError::NotFound(format!("素材 #{id}")));
        }
        Ok(())
    }

    pub async fn delete_many(&self, ids: &[i64]) -> AppResult<u64> {
        self.repo.soft_delete_many(ids).await
    }

    pub async fn clear(&self) -> AppResult<u64> {
        self.repo.delete_all().await
    }
}
