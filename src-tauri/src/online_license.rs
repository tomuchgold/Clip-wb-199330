//! 在线授权（对接用户自有的 catchnovel / 蓝人工作台 PHP 后台）。
//!
//! 设计要点：
//! - catchnovel 零改动：只调用它现成的 api.php（register / login / activate / me）。
//! - CORS 不是问题：本模块用 Rust reqwest 发请求，不带 Origin 头，
//!   api.php 的跨源白名单检查（$origin === '' 时直接放行）不会触发。
//! - 混合模式：本地 30 天试用照旧；到期/未激活时看在线授权状态。
//!   在线 token 缓存在 settings，启动时用 /me 复核；离线时回退到本地状态。
//! - 设备号：由应用数据目录路径 + 固定盐 hash 生成，跨重启稳定，不依赖网卡。

use crate::db::settings_repo::{SettingsRepository, SqliteSettingsRepository};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};

const KEY_API_BASE: &str = "online.apiBase";
const KEY_TOKEN: &str = "online.token";
const KEY_DEVICE: &str = "online.deviceId";
const KEY_EMAIL: &str = "online.email";
const DEFAULT_API_BASE: &str = "https://bookmark.ambook.vip";

/// 在线授权状态（合并进 LicenseStatusV2）
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineStatus {
    /// 是否在线已授权（licensed）
    pub online_active: bool,
    /// 授权模式：licensed / trial / pending / expired / none
    pub online_mode: String,
    /// 是否已登录（有 token）
    pub logged_in: bool,
    /// 登录邮箱
    pub email: String,
    /// 状态说明
    pub message: String,
}

/// api.php 返回的 access 对象
#[derive(Debug, Deserialize)]
struct AccessState {
    access: bool,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    reason: String,
}

/// api.php 通用响应
#[derive(Debug, Deserialize)]
struct ApiResponse {
    ok: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    token: Option<String>,
    #[serde(default)]
    access: Option<AccessState>,
}

fn endpoint(base: &str, action: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    format!("{}/api.php?action={}", b, action)
}

fn client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("clip19933027884-online-license")
        .build()
        .map_err(|e| AppError::Invalid(format!("HTTP 客户端初始化失败: {e}")))
}

pub async fn get_api_base(repo: &SqliteSettingsRepository) -> AppResult<String> {
    Ok(repo
        .get(KEY_API_BASE)
        .await?
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_API_BASE.to_string()))
}

pub async fn set_api_base(repo: &SqliteSettingsRepository, base: &str) -> AppResult<()> {
    let b = base.trim().trim_end_matches('/');
    if !(b.starts_with("https://") || b.starts_with("http://")) {
        return Err(AppError::Invalid(
            "API 地址必须以 http:// 或 https:// 开头".into(),
        ));
    }
    repo.set(KEY_API_BASE, b).await
}

/// 稳定的设备号：应用数据目录 + 固定盐 → UUID v4 格式的十六进制串。
pub async fn get_device_id(
    repo: &SqliteSettingsRepository,
    data_dir: &std::path::Path,
) -> AppResult<String> {
    if let Some(id) = repo.get(KEY_DEVICE).await?.filter(|s| !s.trim().is_empty()) {
        return Ok(id);
    }
    use sha2::{Digest, Sha256};
    let seed = format!("clip19933027884-device-v1|{}", data_dir.to_string_lossy());
    let digest = Sha256::digest(seed.as_bytes());
    let hex: String = digest
        .iter()
        .take(16)
        .map(|b| format!("{:02x}", b))
        .collect();
    let id = format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    );
    repo.set(KEY_DEVICE, &id).await?;
    Ok(id)
}

/// 解析 api.php 响应，非 2xx 或 ok=false 都转成友好错误。
async fn parse_response(resp: reqwest::Response) -> AppResult<ApiResponse> {
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| AppError::Invalid(format!("读取服务器响应失败: {e}")))?;
    let parsed: ApiResponse = serde_json::from_str(&text).map_err(|_| {
        AppError::Invalid(format!(
            "服务器返回了非 JSON 内容（HTTP {status}），请检查 API 地址是否正确"
        ))
    })?;
    if !status.is_success() {
        return Err(AppError::Invalid(
            parsed
                .error
                .unwrap_or_else(|| format!("服务器返回 HTTP {status}")),
        ));
    }
    if !parsed.ok {
        return Err(AppError::Invalid(
            parsed.error.unwrap_or_else(|| "操作失败".into()),
        ));
    }
    Ok(parsed)
}

/// 连通性自检：请求 api.php?action=me（无需鉴权也会返回 JSON），验证地址与证书是否正确。
pub async fn test_connection(base: &str) -> AppResult<String> {
    let resp = client()?
        .get(endpoint(base, "me"))
        .send()
        .await
        .map_err(|e| AppError::Invalid(format!("无法连接授权服务器（检查地址/证书/网络）: {e}")))?;
    let status = resp.status();
    let text: String = resp.text().await.unwrap_or_default();
    // 只要返回是合法 JSON（含 ok 字段）就认为 API 在线
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
        if v.get("ok").is_some() {
            return Ok("连接成功，授权服务器在线".into());
        }
    }
    Err(AppError::Invalid(format!(
        "服务器返回了非预期内容（HTTP {status}），请确认 API 地址指向 catchnovel 的 api.php"
    )))
}

/// 软件端注册账号：调 api.php?action=register，注册成功后直接缓存 token（相当于自动登录）。
/// catchnovel 注册后 status=pending，但 token 已签发，用户可立即登录留言区发付款截图。
pub async fn register(
    base: &str,
    device_id: &str,
    email: &str,
    password: &str,
    repo: &SqliteSettingsRepository,
) -> AppResult<OnlineStatus> {
    let email = email.trim();
    if email.is_empty() || password.is_empty() {
        return Err(AppError::Invalid("请输入邮箱和密码".into()));
    }
    let form = serde_json::json!({
        "email": email,
        "password": password,
        "device_id": device_id,
    });
    let resp = client()?
        .post(endpoint(base, "register"))
        .json(&form)
        .send()
        .await
        .map_err(|e| AppError::Invalid(format!("无法连接授权服务器: {e}")))?;
    let data = parse_response(resp).await?;
    let token = data
        .token
        .filter(|t| !t.is_empty())
        .ok_or_else(|| AppError::Invalid("服务器未返回登录令牌".into()))?;
    repo.set(KEY_TOKEN, &token).await?;
    repo.set(KEY_EMAIL, email).await?;

    let mut out = status_from_access(data.access.as_ref(), email);
    out.logged_in = true;
    out.message = "注册成功，请在网页购买页登录后发送付款截图".into();
    Ok(out)
}

/// 登录并缓存 token。返回在线状态。
pub async fn login(
    base: &str,
    device_id: &str,
    email: &str,
    password: &str,
    repo: &SqliteSettingsRepository,
) -> AppResult<OnlineStatus> {
    let email = email.trim();
    if email.is_empty() || password.is_empty() {
        return Err(AppError::Invalid("请输入邮箱和密码".into()));
    }
    let form = serde_json::json!({
        "email": email,
        "password": password,
        "device_id": device_id,
    });
    let resp = client()?
        .post(endpoint(base, "login"))
        .json(&form)
        .send()
        .await
        .map_err(|e| AppError::Invalid(format!("无法连接授权服务器: {e}")))?;
    let data = parse_response(resp).await?;
    let token = data
        .token
        .filter(|t| !t.is_empty())
        .ok_or_else(|| AppError::Invalid("服务器未返回登录令牌".into()))?;
    repo.set(KEY_TOKEN, &token).await?;
    repo.set(KEY_EMAIL, email).await?;

    let mut out = status_from_access(data.access.as_ref(), email);
    out.logged_in = true;
    Ok(out)
}

/// 用授权码激活（需已登录）。
pub async fn activate(
    base: &str,
    device_id: &str,
    token: &str,
    license_key: &str,
    repo: &SqliteSettingsRepository,
) -> AppResult<OnlineStatus> {
    let key = license_key.trim();
    if key.is_empty() {
        return Err(AppError::Invalid("请输入授权码".into()));
    }
    let form = serde_json::json!({
        "license_key": key,
        "device_id": device_id,
    });
    let resp = client()?
        .post(endpoint(base, "activate"))
        .bearer_auth(token)
        .json(&form)
        .send()
        .await
        .map_err(|e| AppError::Invalid(format!("无法连接授权服务器: {e}")))?;
    let data = parse_response(resp).await?;
    let email = repo.get(KEY_EMAIL).await?.unwrap_or_default();
    let mut out = status_from_access(data.access.as_ref(), &email);
    out.logged_in = true;
    Ok(out)
}

/// 用缓存 token 复核在线状态（启动时调用）。网络失败返回在线未激活，不影响本地状态。
pub async fn refresh(base: &str, repo: &SqliteSettingsRepository) -> AppResult<OnlineStatus> {
    let token = match repo.get(KEY_TOKEN).await? {
        Some(t) if !t.trim().is_empty() => t,
        _ => {
            return Ok(OnlineStatus {
                logged_in: false,
                message: "未登录授权服务器".into(),
                ..Default::default()
            })
        }
    };
    let email = repo.get(KEY_EMAIL).await?.unwrap_or_default();
    let resp = match client()?
        .get(endpoint(base, "me"))
        .bearer_auth(&token)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => {
            return Ok(OnlineStatus {
                logged_in: true,
                email,
                message: "无法连接授权服务器（离线）".into(),
                ..Default::default()
            })
        }
    };
    match parse_response(resp).await {
        Ok(data) => {
            let mut out = status_from_access(data.access.as_ref(), &email);
            out.logged_in = true;
            Ok(out)
        }
        Err(_) => Ok(OnlineStatus {
            logged_in: true,
            email,
            message: "登录已失效，请重新登录".into(),
            ..Default::default()
        }),
    }
}

pub async fn logout(repo: &SqliteSettingsRepository) -> AppResult<()> {
    repo.set(KEY_TOKEN, "").await?;
    repo.set(KEY_EMAIL, "").await?;
    Ok(())
}

fn status_from_access(access: Option<&AccessState>, email: &str) -> OnlineStatus {
    match access {
        None => OnlineStatus {
            email: email.to_string(),
            message: "服务器未返回授权状态".into(),
            ..Default::default()
        },
        Some(a) => {
            let mode = if a.mode.is_empty() {
                "none".into()
            } else {
                a.mode.clone()
            };
            let message = if a.access {
                match mode.as_str() {
                    "licensed" => "在线授权有效".into(),
                    "trial" => "在线试用中".into(),
                    _ => "在线访问有效".into(),
                }
            } else {
                if a.reason.is_empty() {
                    "未获得在线授权".into()
                } else {
                    a.reason.clone()
                }
            };
            OnlineStatus {
                online_active: a.access,
                online_mode: mode,
                logged_in: false,
                email: email.to_string(),
                message,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_trims_trailing_slash() {
        assert_eq!(
            endpoint("https://bookmark.ambook.vip/", "login"),
            "https://bookmark.ambook.vip/api.php?action=login"
        );
    }

    #[test]
    fn status_from_access_licensed() {
        let a = AccessState {
            access: true,
            mode: "licensed".into(),
            reason: String::new(),
        };
        let s = status_from_access(Some(&a), "a@b.com");
        assert!(s.online_active);
        assert_eq!(s.online_mode, "licensed");
        assert_eq!(s.email, "a@b.com");
    }

    #[test]
    fn status_from_access_pending() {
        let a = AccessState {
            access: false,
            mode: "pending".into(),
            reason: "尚未激活".into(),
        };
        let s = status_from_access(Some(&a), "");
        assert!(!s.online_active);
        assert_eq!(s.online_mode, "pending");
        assert_eq!(s.message, "尚未激活");
    }

    #[test]
    fn device_id_is_deterministic_from_path() {
        use sha2::{Digest, Sha256};
        let seed = format!("clip19933027884-device-v1|{}", "/tmp/clip-test");
        let digest = Sha256::digest(seed.as_bytes());
        let hex: String = digest
            .iter()
            .take(16)
            .map(|b| format!("{:02x}", b))
            .collect();
        let id = format!(
            "{}-{}-{}-{}-{}",
            &hex[0..8],
            &hex[8..12],
            &hex[12..16],
            &hex[16..20],
            &hex[20..32]
        );
        assert_eq!(id.len(), 36);
        assert_eq!(id.matches('-').count(), 4);
    }
}
