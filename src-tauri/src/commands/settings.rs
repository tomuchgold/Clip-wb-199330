use crate::db::settings_repo::{SettingsRepository, SqliteSettingsRepository};
use crate::error::AppResult;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub async fn settings_get(key: String, state: State<'_, AppState>) -> AppResult<Option<String>> {
    SqliteSettingsRepository::new(state.pool.clone())
        .get(&key)
        .await
}

#[tauri::command]
pub async fn settings_set(key: String, value: String, state: State<'_, AppState>) -> AppResult<()> {
    SqliteSettingsRepository::new(state.pool.clone())
        .set(&key, &value)
        .await
}
