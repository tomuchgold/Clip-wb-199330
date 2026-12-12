use crate::db::settings_repo::{SettingsRepository, SqliteSettingsRepository};
use crate::error::{AppError, AppResult};
use crate::license::{compute_status, now_ms, verify_code, LicenseStatus};
use crate::state::AppState;
use tauri::State;

const KEY_INSTALLED: &str = "license.installedAt";
const KEY_CODE: &str = "license.code";

/// 读取授权状态；首次调用写入安装时间，开始 30 天试用。
pub async fn status_inner(pool: &sqlx::SqlitePool) -> AppResult<LicenseStatus> {
    let repo = SqliteSettingsRepository::new(pool.clone());
    let now = now_ms();
    let installed = match repo.get(KEY_INSTALLED).await? {
        Some(v) => v.parse::<i64>().unwrap_or(now),
        None => {
            repo.set(KEY_INSTALLED, &now.to_string()).await?;
            now
        }
    };
    let code = repo.get(KEY_CODE).await?;
    Ok(compute_status(code.as_deref(), Some(installed), now))
}

#[tauri::command]
pub async fn license_status(state: State<'_, AppState>) -> AppResult<LicenseStatus> {
    status_inner(&state.pool).await
}

#[tauri::command]
pub async fn license_activate(
    code: String,
    state: State<'_, AppState>,
) -> AppResult<LicenseStatus> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let code = code.trim().to_string();
    // 校验：签名正确且未过期（未过期或永久）
    let now = now_ms();
    match verify_code(&code) {
        Some((permanent, exp)) if permanent || exp > now => {}
        _ => {
            return Err(AppError::Invalid(
                "激活码无效或已过期，请检查后重试".to_string(),
            ))
        }
    }
    let status = compute_status(Some(&code), None, now);
    repo.set(KEY_CODE, &code).await?;
    Ok(status)
}
