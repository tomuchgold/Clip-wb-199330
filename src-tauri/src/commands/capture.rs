use crate::capture::service;
use crate::error::AppResult;
use crate::events::CaptureStatePayload;
use crate::library::types::LibraryItem;
use crate::state::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn capture_start(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<CaptureStatePayload> {
    service::start(&app, state.inner()).await
}

#[tauri::command]
pub async fn capture_stop(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<CaptureStatePayload> {
    service::stop(&app, state.inner()).await
}

#[tauri::command]
pub async fn capture_pause(
    app: AppHandle,
    paused: bool,
    state: State<'_, AppState>,
) -> AppResult<CaptureStatePayload> {
    service::set_paused(&app, state.inner(), paused).await
}

#[tauri::command]
pub async fn capture_status(state: State<'_, AppState>) -> AppResult<CaptureStatePayload> {
    service::status(state.inner()).await
}

#[tauri::command]
pub async fn capture_once(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<LibraryItem>> {
    service::capture_once(&app, &state.pool, &state.app_data_dir).await
}
