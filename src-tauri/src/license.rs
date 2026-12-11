//! 本地授权：30 天试用 + HMAC 签名的激活码（离线校验，无需服务器）。
//! 激活码格式：CLIP.&lt;base64url(payload)&gt;.&lt;base64url(hmac)&gt;
//! payload 形如 `exp:1735689600000`（到期毫秒）或 `perm:1`（永久）。
//! 注意：离线授权无法做到绝对防破解，密钥在客户端，仅用于礼貌性收费门槛。

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use hmac_sha256::hmac_sha256;
use serde::Serialize;

/// 应用内固定签名密钥。发布后不要随意更改，否则旧激活码全部失效。
const SIGN_KEY: &str = "clip19933027884-local-license-v1-9f3a7c2e";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseStatus {
    /// 是否处于可用状态（试用中或已激活且未过期）
    pub active: bool,
    /// 是否永久授权
    pub permanent: bool,
    /// 是否通过激活码激活（而非试用）
    pub activated: bool,
    /// 试用剩余天数（已激活时为 0）
    pub trial_days_left: i64,
    /// 到期时间戳（毫秒，永久为 0）
    pub expires_at: i64,
    /// 状态说明文案
    pub message: String,
}

/// 简易 HMAC-SHA256（基于 sha2，避免引入 hmac crate）。
mod hmac_sha256 {
    use sha2::{Digest, Sha256};
    pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
        const BLOCK: usize = 64;
        let mut k = [0u8; BLOCK];
        if key.len() > BLOCK {
            let h = Sha256::digest(key);
            k[..32].copy_from_slice(&h);
        } else {
            k[..key.len()].copy_from_slice(key);
        }
        // inner = ipad(64) || data（data 原始字节，不是其哈希）
        let mut inner = Vec::with_capacity(BLOCK + data.len());
        for b in k.iter() {
            inner.push(b ^ 0x36);
        }
        inner.extend_from_slice(data);
        let inner_hash = Sha256::digest(&inner);

        // outer = opad(64) || inner_hash
        let mut outer = Vec::with_capacity(BLOCK + 32);
        for b in k.iter() {
            outer.push(b ^ 0x5c);
        }
        outer.extend_from_slice(&inner_hash);
        let out = Sha256::digest(&outer);
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&out);
        arr
    }
}

fn sign(payload: &str) -> String {
    let mac = hmac_sha256(SIGN_KEY.as_bytes(), payload.as_bytes());
    URL_SAFE_NO_PAD.encode(mac)
}

/// 生成激活码（供发码工具调用）。exp_ms=0 表示永久。
pub fn generate_code(exp_ms: i64) -> String {
    let payload = if exp_ms <= 0 {
        "perm:1".to_string()
    } else {
        format!("exp:{}", exp_ms)
    };
    let p = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    // 用点号分隔：base64url 含 '-' 和 '_'，用 '-' 做分隔符会与签名内容冲突
    format!("CLIP.{}.{}", p, sign(&payload))
}

/// 校验激活码，返回 (是否永久, 到期毫秒)。签名错误 / 格式错误返回 None。
pub fn verify_code(code: &str) -> Option<(bool, i64)> {
    let code = code.trim();
    let rest = code.strip_prefix("CLIP.")?;
    let (p, s) = rest.split_once('.')?;
    let payload_bytes = URL_SAFE_NO_PAD.decode(p).ok()?;
    let payload = std::str::from_utf8(&payload_bytes).ok()?;
    if sign(payload) != s {
        return None;
    }
    if payload == "perm:1" {
        return Some((true, 0));
    }
    let exp = payload.strip_prefix("exp:")?.parse::<i64>().ok()?;
    Some((false, exp))
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// 根据 stored code / installed_at 计算状态。
pub fn compute_status(code: Option<&str>, installed_at: Option<i64>, now: i64) -> LicenseStatus {
    const TRIAL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

    if let Some(code) = code {
        if let Some((permanent, exp)) = verify_code(code) {
            if permanent || exp > now {
                return LicenseStatus {
                    active: true,
                    permanent,
                    activated: true,
                    trial_days_left: 0,
                    expires_at: exp,
                    message: if permanent {
                        "已永久授权，感谢支持！".to_string()
                    } else {
                        "激活码有效".to_string()
                    },
                };
            }
            return LicenseStatus {
                active: false,
                permanent: false,
                activated: true,
                trial_days_left: 0,
                expires_at: exp,
                message: "激活码已过期，请续费".to_string(),
            };
        }
    }

    let start = installed_at.unwrap_or(now);
    let end = start + TRIAL_MS;
    let left_ms = end - now;
    if left_ms > 0 {
        LicenseStatus {
            active: true,
            permanent: false,
            activated: false,
            trial_days_left: (left_ms / 86_400_000).max(0) + 1,
            expires_at: end,
            message: format!("试用中，剩余约 {} 天", (left_ms / 86_400_000).max(0) + 1),
        }
    } else {
        LicenseStatus {
            active: false,
            permanent: false,
            activated: false,
            trial_days_left: 0,
            expires_at: end,
            message: "30 天试用已结束，请输入激活码".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn python_generated_permanent_code_accepted() {
        // 由 tools/gen_license.py 0 生成，验证跨语言签名一致
        let code = "CLIP.cGVybTox.xoQpz3qMcm0tmIRvbXQ9GyXARTJ0Y33oUrtHa2rMAZo";
        let (perm, exp) = verify_code(code).expect("Python 生成的永久码应被接受");
        assert!(perm);
        assert_eq!(exp, 0);
    }

    #[test]
    fn code_roundtrip_permanent() {
        let code = generate_code(0);
        let (perm, exp) = verify_code(&code).unwrap();
        assert!(perm);
        assert_eq!(exp, 0);
    }

    #[test]
    fn code_roundtrip_expiry() {
        let code = generate_code(1_800_000_000_000);
        let (perm, exp) = verify_code(&code).unwrap();
        assert!(!perm);
        assert_eq!(exp, 1_800_000_000_000);
    }

    #[test]
    fn tampered_code_rejected() {
        let code = generate_code(1_800_000_000_000);
        let bad = format!("{}x", code);
        assert!(verify_code(&bad).is_none());
        assert!(verify_code("CLIP-xxxx-yyyy").is_none());
    }

    #[test]
    fn trial_and_expiry_status() {
        let now = 1_700_000_000_000;
        let s = compute_status(None, Some(now - 5 * 86_400_000), now);
        assert!(s.active);
        assert!(!s.activated);
        assert!(s.trial_days_left > 0);
        let s2 = compute_status(None, Some(now - 31 * 86_400_000), now);
        assert!(!s2.active);
    }

    #[test]
    fn activated_code_overrides_trial() {
        let now = 1_700_000_000_000;
        let code = generate_code(now + 86_400_000);
        let s = compute_status(Some(&code), Some(now - 31 * 86_400_000), now);
        assert!(s.active);
        assert!(s.activated);
        assert!(!s.permanent);
    }
}

