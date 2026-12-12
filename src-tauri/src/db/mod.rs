pub mod block_repo;
pub mod block_source_repo;
pub mod clipboard_repo;
pub mod library_repo;
pub mod page_repo;
pub mod settings_repo;

use crate::error::{AppError, AppResult};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqliteSynchronous};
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
        // 用 DELETE（rollback journal）而非 WAL：本工具写入频率极低，可靠性优先。
        // WAL 下若进程被强制退出（托盘 app.exit(0) 不走析构），未 checkpoint 的
        // 事务滞留在 -wal 文件；macOS 重启/清理临时文件时可能丢失，表现为"原料没了"。
        // DELETE 模式每次提交直接落盘主库，配合 synchronous=FULL，重启后不丢。
        .journal_mode(SqliteJournalMode::Delete)
        .synchronous(SqliteSynchronous::Full)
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

/// 把旧版本写入的 `@bg asset:assets/backgrounds/...` 相对路径升级成绝对路径。
///
/// v0.6.19 及之前，选背景图会把相对路径写进 Markdown，前端同步渲染时无法拼出
/// app_data_dir，convertFileSrc 会解析到进程工作目录，导致背景图一直不显示。
/// 启动时跑一次，既修好历史页面，又不用前端引入异步路径初始化。
pub async fn migrate_legacy_background_paths(
    pool: &SqlitePool,
    app_data_dir: &Path,
) -> AppResult<u64> {
    let base = app_data_dir.to_string_lossy().replace('\\', "/");
    let replacement = format!("@bg asset:{}/assets/", base.trim_end_matches('/'));
    let result = sqlx::query(
        "UPDATE blocks SET content_text = REPLACE(content_text, ?, ?) \
         WHERE content_text LIKE '%@bg asset:assets/%'",
    )
    .bind("@bg asset:assets/")
    .bind(replacement)
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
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
    async fn legacy_background_paths_are_migrated() {
        let dir = std::env::temp_dir().join(format!("clipcraft-bg-test-{}", uuid::Uuid::new_v4()));
        let pool = init_pool(&dir.join("test.sqlite")).await.unwrap();
        let pages = SqlitePageRepository::new(pool.clone());
        let page = pages.create("背景图迁移", now_ms()).await.unwrap();
        let blocks = SqliteBlockRepository::new(pool.clone());
        let block = blocks
            .insert(
                &NewBlock {
                    page_id: page.id,
                    kind: BlockType::Text,
                    content_text: Some("@bg asset:assets/backgrounds/old.png\n正文".into()),
                    image_path: None,
                    sort_key: 1000.0,
                },
                now_ms(),
            )
            .await
            .unwrap();

        assert_eq!(
            migrate_legacy_background_paths(&pool, &dir).await.unwrap(),
            1
        );
        let saved = blocks.get(block.id).await.unwrap().unwrap();
        let expected = format!(
            "@bg asset:{}/assets/backgrounds/old.png",
            dir.to_string_lossy().replace('\\', "/")
        );
        assert!(saved.content_text.unwrap().contains(&expected));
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

    /// 回归测试：模拟"关掉软件再打开"——连接池完全释放后重开，
    /// 已捕获的原料必须还在。这正是 macOS ARM 上曾出现"重启后原料消失"的场景。
    #[tokio::test]
    async fn captured_items_survive_reopen() {
        let dir = std::env::temp_dir().join(format!("clipcraft-reopen-{}", uuid::Uuid::new_v4()));
        let db = dir.join("clipcraft.sqlite");

        // 第一次会话：写入一条原料，然后 drop 连接池（模拟退出）
        {
            let pool = init_pool(&db).await.unwrap();
            sqlx::query(
                "INSERT INTO clipboard_items(kind, content_text, content_hash, captured_at) \
                 VALUES ('text', '重启后应还在', 'hash-reopen', ?)",
            )
            .bind(now_ms())
            .execute(&pool)
            .await
            .unwrap();
        }

        // 第二次会话：重新打开同一个数据库文件，原料必须仍可读
        {
            let pool = init_pool(&db).await.unwrap();
            let n: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM clipboard_items WHERE content_text = '重启后应还在'",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(n, 1, "关掉软件再打开后原料不应丢失");
        }
    }
}

#[cfg(test)]
mod capture_multi_tests {
    use super::*;
    use crate::capture::types::{CapturedContent, CapturedKind};
    use crate::db::clipboard_repo::{ClipboardRepository, SqliteClipboardRepository};
    use crate::db::library_repo::{LibraryRepository, SqliteLibraryRepository};
    use crate::library::types::LibraryQuery;

    /// 连续捕获多条不同内容，重启后必须全部还在（回归"只剩最后一条"）。
    #[tokio::test]
    async fn multiple_captures_all_persist() {
        let dir = std::env::temp_dir().join(format!("clipcraft-multi-{}", uuid::Uuid::new_v4()));
        let db = dir.join("clipcraft.sqlite");
        let clip_repo;
        {
            let pool = init_pool(&db).await.unwrap();
            clip_repo = SqliteClipboardRepository::new(pool.clone());
            for i in 0..5 {
                let c = CapturedContent {
                    kind: CapturedKind::Text,
                    content_text: Some(format!("原料第{}条", i)),
                    content_html: None,
                    image_bytes: None,
                    mime: Some("text/plain".into()),
                    byte_size: 16,
                    content_hash: format!("hash-{}", i),
                    source_app: None,
                    captured_at: now_ms() + i,
                };
                clip_repo.insert_captured(&c, None).await.unwrap();
            }
        }
        // 重新打开读取
        {
            let pool = init_pool(&db).await.unwrap();
            let repo = SqliteLibraryRepository::new(pool.clone());
            let items = repo
                .list(&LibraryQuery {
                    limit: Some(2000),
                    ..Default::default()
                })
                .await
                .unwrap();
            assert_eq!(items.len(), 5, "连续捕获5条，重启后应全部在库");
        }
    }
}
