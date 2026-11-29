//! 捕获模块运行诊断。
//!
//! 记录捕获线程是否活着、最近一次系统剪贴板读取结果、最近错误等，
//! 通过 `capture_status` 命令暴露给前端，让用户能直接确认
//! "clip199 是否真的和 Windows 系统剪贴板打通了"。

use serde::Serialize;
use std::sync::{Mutex, OnceLock};

/// 系统剪贴板的一次探针结果（只读，不写库）。
/// 系统剪贴板原始内容的快速指纹。
///
/// 目的是在不解码图片、不重编码 PNG 的前提下判断内容是否变化。
/// 图片直接对 arboard 返回的原始字节做 SHA-256；文本对 UTF-8 字节做 SHA-256。
/// 只有指纹变化时才进入完整的解码/PNG/入库流程。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFingerprint {
    pub kind: u8, // 1=text, 2=image
    pub len: usize,
    pub hash: String,
}

impl RawFingerprint {
    pub fn text(bytes: &[u8]) -> Self {
        Self {
            kind: 1,
            len: bytes.len(),
            hash: sha256(bytes),
        }
    }

    pub fn image(bytes: &[u8]) -> Self {
        Self {
            kind: 2,
            len: bytes.len(),
            hash: sha256(bytes),
        }
    }
}

fn sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardProbe {
    /// 是否成功打开并读取了系统剪贴板
    pub ok: bool,
    /// 读取到的类型：text / image / empty
    pub kind: String,
    /// 文本预览（最多 200 字符）
    pub text_preview: Option<String>,
    /// 文本完整字符数
    pub text_length: Option<usize>,
    /// 图片宽高
    pub image_size: Option<(u32, u32)>,
    /// 错误信息（失败时）
    pub error: Option<String>,
    /// 探针时间戳（毫秒）
    pub at: i64,
}

impl ClipboardProbe {
    pub fn error(msg: impl Into<String>) -> Self {
        Self {
            ok: false,
            kind: "error".into(),
            text_preview: None,
            text_length: None,
            image_size: None,
            error: Some(msg.into()),
            at: crate::db::now_ms(),
        }
    }
}

/// 聚合的捕获诊断状态，供前端展示。
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDiagnostics {
    /// 捕获线程是否正在运行
    pub alive: bool,
    /// 累计成功读取系统剪贴板次数
    pub reads: u64,
    /// 累计成功入库次数（非重复）
    pub captures: u64,
    /// 累计错误次数
    pub errors: u64,
    /// 因原始内容指纹未变化而跳过的重复读取次数
    pub skipped: u64,
    /// 最近一次错误
    pub last_error: Option<String>,
    /// 最近一次成功捕获的时间戳（毫秒）
    pub last_capture_at: Option<i64>,
    /// 最近一次成功捕获的类型
    pub last_capture_kind: Option<String>,
    /// 最近一次系统剪贴板探针结果
    pub last_probe: Option<ClipboardProbe>,
}

#[derive(Default)]
struct Inner {
    diag: CaptureDiagnostics,
    /// 上一次读到的系统剪贴板原始指纹，用于跳过未变化内容的完整处理。
    last_raw: Option<RawFingerprint>,
    /// 因指纹未变化而跳过的重复读取次数，用于观测优化效果。
    skipped: u64,
}

static STATE: OnceLock<Mutex<Inner>> = OnceLock::new();

fn inner() -> &'static Mutex<Inner> {
    STATE.get_or_init(|| Mutex::new(Inner::default()))
}

pub fn snapshot() -> CaptureDiagnostics {
    inner()
        .lock()
        .map(|s| {
            let mut d = s.diag.clone();
            d.skipped = s.skipped;
            d
        })
        .unwrap_or_default()
}

pub fn set_alive(alive: bool) {
    if let Ok(mut s) = inner().lock() {
        s.diag.alive = alive;
    }
}

pub fn record_read() {
    if let Ok(mut s) = inner().lock() {
        s.diag.reads = s.diag.reads.saturating_add(1);
    }
}

pub fn record_capture(kind: &str) {
    if let Ok(mut s) = inner().lock() {
        s.diag.captures = s.diag.captures.saturating_add(1);
        s.diag.last_capture_at = Some(crate::db::now_ms());
        s.diag.last_capture_kind = Some(kind.to_string());
    }
}

pub fn record_error(msg: impl Into<String>) {
    let msg = msg.into();
    // 与诊断日志相互独立：这里只更新内存状态供 UI 读取。
    if let Ok(mut s) = inner().lock() {
        s.diag.errors = s.diag.errors.saturating_add(1);
        s.diag.last_error = Some(msg);
    }
}

pub fn clear_error() {
    if let Ok(mut s) = inner().lock() {
        s.diag.last_error = None;
    }
}

pub fn record_probe(probe: ClipboardProbe) {
    if let Ok(mut s) = inner().lock() {
        s.diag.last_probe = Some(probe);
    }
}

/// 窥视：指纹是否与上次成功处理的内容相同（只读，不改缓存）。
pub fn is_unchanged(fp: &RawFingerprint) -> bool {
    inner()
        .lock()
        .map(|s| s.last_raw.as_ref() == Some(fp))
        .unwrap_or(false)
}

/// 记录一次因指纹未变化而跳过，供 UI 观测优化效果。
pub fn note_skip() {
    if let Ok(mut s) = inner().lock() {
        s.skipped = s.skipped.saturating_add(1);
    }
}

/// 只在内容被完整处理成功后调用，推进指纹缓存。
/// 这样即便数据库偶发写入失败，下一轮仍会重试，不会漏掉内容。
pub fn mark_processed(fp: RawFingerprint) {
    if let Ok(mut s) = inner().lock() {
        s.last_raw = Some(fp);
    }
}

/// 只读探针：打开系统剪贴板并读取当前内容，不写库、不改变剪贴板。
/// arboard 句柄不是 Send，限定在同步函数内，不跨 await。
pub fn probe_clipboard() -> ClipboardProbe {
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(c) => c,
        Err(e) => return ClipboardProbe::error(format!("打开系统剪贴板失败: {e}")),
    };

    if let Ok(text) = clipboard.get_text() {
        let length = text.chars().count();
        let preview: String = text.chars().take(200).collect();
        let probe = ClipboardProbe {
            ok: true,
            kind: "text".into(),
            text_preview: Some(preview),
            text_length: Some(length),
            image_size: None,
            error: None,
            at: crate::db::now_ms(),
        };
        record_probe(probe.clone());
        return probe;
    }

    if let Ok(image) = clipboard.get_image() {
        let probe = ClipboardProbe {
            ok: true,
            kind: "image".into(),
            text_preview: None,
            text_length: None,
            image_size: Some((image.width as u32, image.height as u32)),
            error: None,
            at: crate::db::now_ms(),
        };
        record_probe(probe.clone());
        return probe;
    }

    let probe = ClipboardProbe {
        ok: true,
        kind: "empty".into(),
        text_preview: None,
        text_length: None,
        image_size: None,
        error: None,
        at: crate::db::now_ms(),
    };
    record_probe(probe.clone());
    probe
}
