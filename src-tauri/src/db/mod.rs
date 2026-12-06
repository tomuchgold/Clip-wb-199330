pub mod block_repo;
pub mod block_source_repo;
pub mod clipboard_repo;
pub mod library_repo;
pub mod page_repo;
pub mod settings_repo;

use crate::error::{AppError, AppResult};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::SqlitePool;
use std::{path::Path, str::FromStr, time::Duration};

pub async fn init_pool(db_path: &Path) -> AppResult<SqlitePool> {
    if let Some(parent) = db_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let url = format!("sqlite://{}", db_path.to_string_lossy());
    let options = SqliteConnectOptions::from_str(&url)?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

use sqlx::sqlite::SqlitePoolOptions;

/// 把库内相对资源路径转成前端可直接 convertFileSrc 的绝对路径。
pub fn absolute_asset(app_data_dir: &Path, relative: Option<&str>) -> Option<String> {
    relative
        .filter(|p| !p.is_empty())
        .map(|p| app_data_dir.join(p).to_string_lossy().to_string())
}

/// 统一的毫秒时间戳。
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// 把库内错误转成带上下文的业务错误，方便命令层输出可读信息。
pub fn not_found(entity: &str, id: i64) -> AppError {
    AppError::NotFound(format!("{} #{}", entity, id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compose::types::{BlockType, NewBlock};
    use crate::db::block_repo::{BlockRepository, SqliteBlockRepository};
    use crate::db::page_repo::{PageRepository, SqlitePageRepository};

    #[tokio::test]
    async fn migrations_and_repositories_work() {
        let dir = std::env::temp_dir().join(format!("clipcraft-test-{}", uuid::Uuid::new_v4()));
        let pool = init_pool(&dir.join("test.sqlite")).await.unwrap();

        let pages = SqlitePageRepository::new(pool.clone());
        let page = pages.create("测试页面", now_ms()).await.unwrap();
        assert_eq!(page.title, "测试页面");

        let blocks = SqliteBlockRepository::new(pool);
        let block = blocks
            .insert(
                &NewBlock {
                    page_id: page.id,
                    kind: BlockType::Text,
                    content_text: Some("hello".into()),
                    image_path: None,
                    sort_key: 1000.0,
                },
                now_ms(),
            )
            .await
            .unwrap();
        assert_eq!(block.kind, BlockType::Text);
        assert_eq!(blocks.list_by_page(page.id).await.unwrap().len(), 1);

        // 自由排版字段能正确落库并读回
        assert!(blocks
            .update_free_layout(block.id, true, 120.0, 80.0, 360.0, -3, now_ms())
            .await
            .unwrap());
        let saved = blocks.get(block.id).await.unwrap().unwrap();
        assert_eq!(saved.free_layer, 1);
        assert_eq!(saved.pos_x, 120.0);
        assert_eq!(saved.pos_y, 80.0);
        assert_eq!(saved.pos_w, 360.0);
        assert_eq!(saved.pos_z, -3);
    }

    #[tokio::test]
    async fn library_pin_and_bulk_delete_work() {
        use crate::db::library_repo::{LibraryRepository, SqliteLibraryRepository};
        use crate::library::types::LibraryQuery;

        let dir = std::env::temp_dir().join(format!("clipcraft-lib-test-{}", uuid::Uuid::new_v4()));
        let pool = init_pool(&dir.join("test.sqlite")).await.unwrap();
        sqlx::query(
            "INSERT INTO clipboard_items(kind, content_text, content_hash, captured_at) \
             VALUES ('text', 'hello', 'hash-1', ?)",
        )
        .bind(now_ms())
        .execute(&pool)
        .await
        .unwrap();

        let repo = SqliteLibraryRepository::new(pool);
        let query = LibraryQuery {
            limit: Some(10),
            ..Default::default()
        };
        let items = repo.list(&query).await.unwrap();
        assert_eq!(items.len(), 1);
        let id = items[0].id;

        assert!(repo.set_pin(id, true).await.unwrap());
        assert!(repo.list(&query).await.unwrap()[0].is_pinned);

        assert_eq!(repo.soft_delete_many(&[id]).await.unwrap(), 1);
        assert!(repo.list(&query).await.unwrap().is_empty());
    }
}
