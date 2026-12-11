use crate::bridge::snapshot::BridgeService;
use crate::compose::types::Block;
use crate::error::AppResult;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub async fn bridge_insert_item_as_block(
    item_id: i64,
    page_id: i64,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .insert_item_as_block(item_id, page_id)
        .await
}

#[tauri::command]
pub async fn bridge_paste_clipboard_as_block(
    page_id: i64,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .paste_clipboard_as_block(page_id)
        .await
}

#[tauri::command]
pub async fn bridge_insert_item_at(
    item_id: i64,
    page_id: i64,
    index: usize,
    state: State<'_, AppState>,
) -> AppResult<Vec<Block>> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .insert_item_at(item_id, page_id, index)
        .await
}

#[tauri::command]
pub async fn bridge_insert_items_in_order(
    item_ids: Vec<i64>,
    page_id: i64,
    state: State<'_, AppState>,
) -> AppResult<Vec<Block>> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .insert_items_in_order(item_ids, page_id)
        .await
}

#[tauri::command]
pub async fn bridge_crop_block_image(
    block_id: i64,
    ratio: String,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .crop_block_image(block_id, &ratio)
        .await
}

#[tauri::command]
pub async fn bridge_save_block_image(
    block_id: i64,
    data_url: String,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .save_block_image_data(block_id, &data_url)
        .await
}

#[tauri::command]
pub async fn bridge_export_html(
    page_id: i64,
    output_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .export_html(page_id, std::path::Path::new(&output_path))
        .await
}

/// 全部导出：每个页面导出为单独 HTML + 生成 index.html 索引。
#[tauri::command]
pub async fn bridge_export_all_html(
    output_dir: String,
    stamp: String,
    state: State<'_, AppState>,
) -> AppResult<(String, Vec<String>)> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .export_all_html(std::path::Path::new(&output_dir), &stamp)
        .await
}

#[tauri::command]
pub async fn bridge_export_pdf(
    page_id: i64,
    output_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .export_pdf(page_id, std::path::Path::new(&output_path))
        .await
}

#[tauri::command]
pub async fn bridge_export_docx(
    page_id: i64,
    output_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .export_docx(page_id, std::path::Path::new(&output_path))
        .await
}

/// 导出幻灯片工具文件夹（当前页每块一张幻灯片）。
#[tauri::command]
pub async fn bridge_export_slideshow_tool(
    page_id: i64,
    output_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .export_slideshow_tool(page_id, std::path::Path::new(&output_path))
        .await
}

#[tauri::command]
pub async fn bridge_copy_page_as_rich_text(
    page_id: i64,
    state: State<'_, AppState>,
) -> AppResult<()> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .copy_page_as_rich_text(page_id)
        .await
}

#[tauri::command]
pub async fn bridge_copy_page_to_clipboard(
    page_id: i64,
    state: State<'_, AppState>,
) -> AppResult<()> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .copy_page_to_clipboard(page_id)
        .await
}

#[tauri::command]
pub async fn bridge_insert_media(
    page_id: i64,
    source_path: String,
    state: State<'_, AppState>,
) -> AppResult<Block> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .insert_media(page_id, &source_path)
        .await
}

#[tauri::command]
pub async fn bridge_import_html(
    source_path: String,
    state: State<'_, AppState>,
) -> AppResult<crate::compose::types::Page> {
    BridgeService::new(state.pool.clone(), state.app_data_dir.clone())
        .import_html(&source_path)
        .await
}
