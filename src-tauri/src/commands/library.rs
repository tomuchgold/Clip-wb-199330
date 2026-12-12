use crate::error::AppResult;
use crate::events::LIBRARY_CHANGED;
use crate::library::service::LibraryService;
use crate::library::types::{LibraryItem, LibraryQuery};
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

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
