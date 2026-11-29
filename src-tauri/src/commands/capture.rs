use crate::capture::{diagnostics, service};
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

/// 只读探针：直接读系统剪贴板并返回内容预览，不写库、不改变剪贴板。
/// 用于让用户一键确认"clip199 是否真的和 Windows 系统剪贴板打通了"。
#[tauri::command]
pub fn capture_probe() -> diagnostics::ClipboardProbe {
    diagnostics::probe_clipboard()
}

/// 单独取捕获诊断快照（alive / 计数 / 最近错误 / 最近探针）。
#[tauri::command]
pub fn capture_diagnostics() -> diagnostics::CaptureDiagnostics {
    diagnostics::snapshot()
}
