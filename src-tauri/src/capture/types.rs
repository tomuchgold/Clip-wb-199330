use serde::{Deserialize, Serialize};
use std::str::FromStr;
use tokio::sync::{oneshot, watch};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapturedKind {
    Text,
    Html,
    Image,
}

impl CapturedKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            CapturedKind::Text => "text",
            CapturedKind::Html => "html",
            CapturedKind::Image => "image",
        }
    }
}

impl FromStr for CapturedKind {
    type Err = crate::error::AppError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "text" => Ok(CapturedKind::Text),
            "html" => Ok(CapturedKind::Html),
            "image" => Ok(CapturedKind::Image),
            other => Err(crate::error::AppError::Invalid(format!(
                "未知素材类型: {other}"
            ))),
        }
    }
}

impl std::fmt::Display for CapturedKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// 捕获模块输出的纯数据，不知道页面的存在。
#[derive(Debug, Clone)]
pub struct CapturedContent {
    pub kind: CapturedKind,
    pub content_text: Option<String>,
    pub content_html: Option<String>,
    pub image_bytes: Option<Vec<u8>>,
    pub mime: Option<String>,
    pub byte_size: i64,
    pub content_hash: String,
    pub source_app: Option<String>,
    pub captured_at: i64,
}

/// 捕获任务的控制句柄。
pub struct CaptureController {
    pub stop: oneshot::Sender<()>,
    pub pause: watch::Sender<bool>,
}
