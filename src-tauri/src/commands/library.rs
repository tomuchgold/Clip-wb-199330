use crate::error::AppResult;
use crate::events::LIBRARY_CHANGED;
use crate::library::service::LibraryService;
use crate::library::types::{LibraryItem, LibraryQuery};
use crate::state::AppState;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, State};

/// 跨窗口拖拽中转槽：原料监视小窗与主窗口是两个独立 webview，
/// HTML5 dataTransfer 无法可靠跨窗口传递，因此用 Rust 全局槽暂存被拖拽的原料 id。
static DRAG_ITEM: OnceLock<Mutex<Option<i64>>> = OnceLock::new();
fn drag_slot() -> &'static Mutex<Option<i64>> {
    DRAG_ITEM.get_or_init(|| Mutex::new(None))
}

/// 监视小窗开始拖拽原料时调用，记下 item id。
#[tauri::command]
pub fn library_drag_begin(item_id: i64) {
    if let Ok(mut slot) = drag_slot().lock() {
        *slot = Some(item_id);
    }
}

/// 拖拽结束（无论是否放置成功）兜底清理。
#[tauri::command]
pub fn library_drag_cancel() {
    if let Ok(mut slot) = drag_slot().lock() {
        *slot = None;
    }
}

/// 主窗口编辑器 drop 时取走正在拖拽的原料 id（取走即清空，避免重复插入）。
#[tauri::command]
pub fn library_drag_take() -> Option<i64> {
    drag_slot().lock().ok().and_then(|mut slot| slot.take())
}

#[tauri::command]
pub async fn library_list(
    query: LibraryQuery,
    state: State<'_, AppState>,
) -> AppResult<Vec<LibraryItem>> {
    let mut items = LibraryService::new(state.pool.clone()).list(&query).await?;
    for item in &mut items {
        item.image_path =
            crate::db::absolute_asset(&state.app_data_dir, item.image_path.as_deref());
    }
    Ok(items)
}

#[tauri::command]
pub async fn library_pin(
    app: AppHandle,
    id: i64,
    pinned: bool,
    state: State<'_, AppState>,
) -> AppResult<()> {
    LibraryService::new(state.pool.clone())
        .set_pin(id, pinned)
        .await?;
    app.emit(LIBRARY_CHANGED, ())?;
    Ok(())
}

#[tauri::command]
pub async fn library_delete(app: AppHandle, id: i64, state: State<'_, AppState>) -> AppResult<()> {
    LibraryService::new(state.pool.clone()).delete(id).await?;
    app.emit(LIBRARY_CHANGED, ())?;
    Ok(())
}

#[tauri::command]
pub async fn library_delete_many(
    app: AppHandle,
    ids: Vec<i64>,
    state: State<'_, AppState>,
) -> AppResult<u64> {
    let count = LibraryService::new(state.pool.clone())
        .delete_many(&ids)
        .await?;
    if count > 0 {
        app.emit(LIBRARY_CHANGED, ())?;
    }
    Ok(count)
}

#[tauri::command]
pub async fn library_clear(app: AppHandle, state: State<'_, AppState>) -> AppResult<u64> {
    let count = LibraryService::new(state.pool.clone()).clear().await?;
    app.emit(LIBRARY_CHANGED, ())?;
    Ok(count)
}
