use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockType {
    Text,
    Image,
    Divider,
}

impl BlockType {
    pub fn as_str(&self) -> &'static str {
        match self {
            BlockType::Text => "text",
            BlockType::Image => "image",
            BlockType::Divider => "divider",
        }
    }
}

impl FromStr for BlockType {
    type Err = crate::error::AppError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "text" => Ok(BlockType::Text),
            "image" => Ok(BlockType::Image),
            "divider" => Ok(BlockType::Divider),
            other => Err(crate::error::AppError::Invalid(format!(
                "未知块类型: {other}"
            ))),
        }
    }
}

impl TryFrom<String> for BlockType {
    type Error = crate::error::AppError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl std::fmt::Display for BlockType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub id: i64,
    pub title: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    pub id: i64,
    pub page_id: i64,
    #[serde(rename = "type")]
    #[sqlx(try_from = "String")]
    pub kind: BlockType,
    pub content_text: Option<String>,
    pub image_path: Option<String>,
    pub sort_key: f64,
    /// 图片是否脱离流式、按绝对坐标自由摆放（0/1）
    pub free_layer: i64,
    pub pos_x: f64,
    pub pos_y: f64,
    /// 显示宽度，0 表示按图片原宽
    pub pos_w: f64,
    /// 层级，越大越靠上；可为负数表示沉到文字下面
    pub pos_z: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewBlock {
    pub page_id: i64,
    #[serde(rename = "type")]
    pub kind: BlockType,
    pub content_text: Option<String>,
    pub image_path: Option<String>,
    pub sort_key: f64,
}

/// 全局笔记搜索命中项：标题或正文命中查询词。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchHit {
    pub page_id: i64,
    pub page_title: String,
    pub block_id: i64,
    /// 命中位置类型：title=页面标题 / block=正文块
    pub kind: String,
    /// 命中上下文片段（已剥离 Markdown 标记，命中词周围带截取）
    pub snippet: String,
    /// 命中在 snippet 中的起始字节（用于前端高亮）
    pub match_start: usize,
    pub match_len: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct BlockSource {
    pub id: i64,
    pub block_id: i64,
    pub clipboard_item_id: Option<i64>,
    pub source_kind: String,
    pub source_hash: String,
    pub source_captured_at: i64,
    pub created_at: i64,
}
