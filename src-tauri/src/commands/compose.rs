use crate::compose::service::ComposeService;
use crate::compose::types::{Block, BlockType, NoteSearchHit, Page};
use crate::error::AppResult;
use crate::events::COMPOSE_CHANGED;
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn page_list(state: State<'_, AppState>) -> AppResult<Vec<Page>> {
    ComposeService::new(state.pool.clone()).list_pages().await
}

#[tauri::command]
pub async fn page_create(
    app: AppHandle,
    title: String,
    state: State<'_, AppState>,
) -> AppResult<Page> {
    let page = ComposeService::new(state.pool.clone())
        .create_page(&title)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(page)
}

#[tauri::command]
pub async fn page_rename(
    app: AppHandle,
    id: i64,
    title: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    ComposeService::new(state.pool.clone())
        .rename_page(id, &title)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(())
}

#[tauri::command]
pub async fn page_delete(app: AppHandle, id: i64, state: State<'_, AppState>) -> AppResult<()> {
    ComposeService::new(state.pool.clone())
        .delete_page(id)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(())
}

/// 全局搜索所有笔记（标题 + 正文），返回命中片段与跳转定位信息。
#[tauri::command]
pub async fn notes_search(
    query: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<NoteSearchHit>> {
    ComposeService::new(state.pool.clone())
        .search_notes(&query, 200)
        .await
}

#[tauri::command]
pub async fn used_item_ids(state: State<'_, AppState>) -> AppResult<Vec<i64>> {
    ComposeService::new(state.pool.clone())
        .used_item_ids()
        .await
}

#[tauri::command]
pub async fn block_list(page_id: i64, state: State<'_, AppState>) -> AppResult<Vec<Block>> {
    let mut blocks = ComposeService::new(state.pool.clone())
        .list_blocks(page_id)
        .await?;
    for block in &mut blocks {
        block.image_path =
            crate::db::absolute_asset(&state.app_data_dir, block.image_path.as_deref());
    }
    Ok(blocks)
}

#[tauri::command]
pub async fn block_create(
    app: AppHandle,
    page_id: i64,
    kind: BlockType,
    content_text: Option<String>,
    image_path: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    let block = ComposeService::new(state.pool.clone())
        .create_block(page_id, kind, content_text, image_path)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(block)
}

#[tauri::command]
pub async fn block_update_text(
    app: AppHandle,
    id: i64,
    text: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    ComposeService::new(state.pool.clone())
        .update_block_text(id, &text)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(())
}

/// 图片自由排版：改绝对坐标 / 宽度 / 层级；free=false 回到流式。
#[tauri::command]
pub async fn block_set_free_layout(
    app: AppHandle,
    id: i64,
    free: bool,
    x: f64,
    y: f64,
    w: f64,
    z: i64,
    state: State<'_, AppState>,
) -> AppResult<()> {
    ComposeService::new(state.pool.clone())
        .update_free_layout(id, free, x, y, w, z)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(())
}

#[tauri::command]
pub async fn block_delete(app: AppHandle, id: i64, state: State<'_, AppState>) -> AppResult<()> {
    ComposeService::new(state.pool.clone())
        .delete_block(id)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(())
}

#[tauri::command]
pub async fn block_merge(
    app: AppHandle,
    page_id: i64,
    ids: Vec<i64>,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    let block = ComposeService::new(state.pool.clone())
        .merge_blocks(page_id, &ids)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(block)
}

#[tauri::command]
pub async fn block_reorder(
    app: AppHandle,
    page_id: i64,
    block_id: i64,
    new_index: usize,
    state: State<'_, AppState>,
) -> AppResult<Vec<Block>> {
    let blocks = ComposeService::new(state.pool.clone())
        .reorder_block(page_id, block_id, new_index)
        .await?;
    app.emit(COMPOSE_CHANGED, ())?;
    Ok(blocks)
}
