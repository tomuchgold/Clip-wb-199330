//! 捕获模块运行诊断。
//!
//! 记录捕获线程是否活着、最近一次系统剪贴板读取结果、最近错误等，
//! 通过 `capture_status` 命令暴露给前端，让用户能直接确认
//! "clip199 是否真的和 Windows 系统剪贴板打通了"。

use serde::Serialize;
use std::sync::{Mutex, OnceLock};

/// 系统剪贴板的一次探针结果（只读，不写库）。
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
}

static STATE: OnceLock<Mutex<Inner>> = OnceLock::new();

fn inner() -> &'static Mutex<Inner> {
    STATE.get_or_init(|| Mutex::new(Inner::default()))
}

pub fn snapshot() -> CaptureDiagnostics {
    inner().lock().map(|s| s.diag.clone()).unwrap_or_default()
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
