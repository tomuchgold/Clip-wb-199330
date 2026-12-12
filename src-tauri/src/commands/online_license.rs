use crate::db::settings_repo::{SettingsRepository, SqliteSettingsRepository};
use crate::error::{AppError, AppResult};
use crate::license::{compute_status, now_ms, LicenseStatus};
use crate::online_license as online;
use crate::online_license::OnlineStatus;
use crate::state::AppState;
use serde::Serialize;
use tauri::State;

const KEY_INSTALLED: &str = "license.installedAt";
const KEY_CODE: &str = "license.code";

/// 前端统一使用的授权状态：本地（试用/本地码）+ 在线（catchnovel）合并结果。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseStatusV2 {
    /// 最终是否可用
    pub active: bool,
    /// 本地永久码
    pub permanent: bool,
    /// 是否通过本地码或在线码激活
    pub activated: bool,
    /// 试用剩余天数
    pub trial_days_left: i64,
    /// 到期时间戳
    pub expires_at: i64,
    /// 状态说明
    pub message: String,
    /// 状态来源：trial / local-code / online
    pub source: String,
    /// 在线授权详情
    pub online: OnlineStatus,
}

fn merge(local: LicenseStatus, online_state: OnlineStatus) -> LicenseStatusV2 {
    // 优先级：在线授权 > 本地永久码 > 本地试用 > 未授权。
    // 用户在网站激活后，即使本地试用尚未到期，也应立即显示「已授权」，
    // 否则会出现「网站已授权、软件仍显示试用剩余天数」的错觉。
    let active = local.active || online_state.online_active;

    let (message, permanent, activated, trial_days_left, final_source) =
        if online_state.online_active {
            // 在线授权优先：网站已激活就是真实授权状态。
            (
                if online_state.online_mode == "licensed" {
                    "已授权".to_string()
                } else {
                    online_state.message.clone()
                },
                false,
                true,
                0,
                "online",
            )
        } else if local.activated {
            // 本地永久/临时码（离线兼容）。
            (
                local.message.clone(),
                local.permanent,
                true,
                0,
                "local-code",
            )
        } else if local.active {
            // 本地试用中，且无在线授权。
            (
                local.message.clone(),
                false,
                false,
                local.trial_days_left,
                "trial",
            )
        } else {
            (
                "试用已结束，请在线登录并输入授权码，或使用本地激活码".to_string(),
                false,
                false,
                0,
                "none",
            )
        };

    LicenseStatusV2 {
        active,
        permanent,
        activated,
        trial_days_left,
        expires_at: local.expires_at,
        message,
        source: final_source.to_string(),
        online: online_state,
    }
}

async fn local_status(pool: &sqlx::SqlitePool) -> AppResult<LicenseStatus> {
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

/// 合并状态：本地优先，本地不可用时看在线。会尝试用缓存 token 复核在线（失败不影响本地）。
#[tauri::command]
pub async fn license_status_v2(state: State<'_, AppState>) -> AppResult<LicenseStatusV2> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let local = local_status(&state.pool).await?;
    let base = online::get_api_base(&repo).await?;
    let online_state = online::refresh(&base, &repo).await.unwrap_or_default();
    Ok(merge(local, online_state))
}

#[tauri::command]
pub async fn online_config_get(state: State<'_, AppState>) -> AppResult<OnlineConfig> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let device_id = online::get_device_id(&repo, &state.app_data_dir).await?;
    Ok(OnlineConfig {
        api_base: online::get_api_base(&repo).await?,
        device_id,
        email: repo.get("online.email").await?.unwrap_or_default(),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineConfig {
    pub api_base: String,
    pub device_id: String,
    pub email: String,
}

#[tauri::command]
pub async fn online_config_set(
    api_base: String,
    state: State<'_, AppState>,
) -> AppResult<OnlineConfig> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    online::set_api_base(&repo, &api_base).await?;
    Ok(OnlineConfig {
        api_base: online::get_api_base(&repo).await?,
        device_id: online::get_device_id(&repo, &state.app_data_dir).await?,
        email: repo.get("online.email").await?.unwrap_or_default(),
    })
}

#[tauri::command]
pub async fn online_test(state: State<'_, AppState>) -> AppResult<String> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let base = online::get_api_base(&repo).await?;
    online::test_connection(&base).await
}

#[tauri::command]
pub async fn online_login(
    email: String,
    password: String,
    state: State<'_, AppState>,
) -> AppResult<LicenseStatusV2> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let base = online::get_api_base(&repo).await?;
    let device_id = online::get_device_id(&repo, &state.app_data_dir).await?;
    let online_state = online::login(&base, &device_id, &email, &password, &repo).await?;
    let local = local_status(&state.pool).await?;
    Ok(merge(local, online_state))
}

#[tauri::command]
pub async fn online_register(
    email: String,
    password: String,
    state: State<'_, AppState>,
) -> AppResult<LicenseStatusV2> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let base = online::get_api_base(&repo).await?;
    let device_id = online::get_device_id(&repo, &state.app_data_dir).await?;
    let online_state = online::register(&base, &device_id, &email, &password, &repo).await?;
    let local = local_status(&state.pool).await?;
    Ok(merge(local, online_state))
}

#[tauri::command]
pub async fn online_activate(
    license_key: String,
    state: State<'_, AppState>,
) -> AppResult<LicenseStatusV2> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    let base = online::get_api_base(&repo).await?;
    let device_id = online::get_device_id(&repo, &state.app_data_dir).await?;
    let token = repo
        .get("online.token")
        .await?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| AppError::Invalid("请先登录授权服务器账号".into()))?;
    let online_state = online::activate(&base, &device_id, &token, &license_key, &repo).await?;
    let local = local_status(&state.pool).await?;
    Ok(merge(local, online_state))
}

#[tauri::command]
pub async fn online_logout(state: State<'_, AppState>) -> AppResult<LicenseStatusV2> {
    let repo = SqliteSettingsRepository::new(state.pool.clone());
    online::logout(&repo).await?;
    let local = local_status(&state.pool).await?;
    Ok(merge(local, OnlineStatus::default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(active: bool, activated: bool) -> LicenseStatus {
        LicenseStatus {
            active,
            permanent: false,
            activated,
            trial_days_left: if active && !activated { 10 } else { 0 },
            expires_at: 0,
            message: "本地状态".into(),
        }
    }

    fn online_state(active: bool, mode: &str) -> OnlineStatus {
        OnlineStatus {
            online_active: active,
            online_mode: mode.into(),
            message: "在线状态".into(),
            ..Default::default()
        }
    }

    #[test]
    fn online_license_beats_local_trial() {
        // 网站已授权时，即使本地试用未到期，也应显示「已授权」而非试用天数。
        let m = merge(local(true, false), online_state(true, "licensed"));
        assert!(m.active);
        assert!(m.activated);
        assert_eq!(m.source, "online");
        assert_eq!(m.message, "已授权");
        assert_eq!(m.trial_days_left, 0);
    }

    #[test]
    fn local_trial_shows_when_no_online() {
        let m = merge(local(true, false), online_state(false, "none"));
        assert!(m.active);
        assert!(!m.activated);
        assert_eq!(m.source, "trial");
        assert_eq!(m.trial_days_left, 10);
    }

    #[test]
    fn online_takes_over_after_trial() {
        let m = merge(local(false, false), online_state(true, "licensed"));
        assert!(m.active);
        assert!(m.activated);
        assert_eq!(m.source, "online");
    }

    #[test]
    fn nothing_available_is_inactive() {
        let m = merge(local(false, false), online_state(false, "pending"));
        assert!(!m.active);
        assert_eq!(m.source, "none");
    }
}
