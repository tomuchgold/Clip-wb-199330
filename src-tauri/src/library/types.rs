use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Text,
    Html,
    Image,
}

impl ItemKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ItemKind::Text => "text",
            ItemKind::Html => "html",
            ItemKind::Image => "image",
        }
    }
}

impl FromStr for ItemKind {
    type Err = crate::error::AppError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "text" => Ok(ItemKind::Text),
            "html" => Ok(ItemKind::Html),
            "image" => Ok(ItemKind::Image),
            other => Err(crate::error::AppError::Invalid(format!(
                "未知素材类型: {other}"
            ))),
        }
    }
}

impl TryFrom<String> for ItemKind {
    type Error = crate::error::AppError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl std::fmt::Display for ItemKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItem {
    pub id: i64,
    #[sqlx(try_from = "String")]
    pub kind: ItemKind,
    pub content_text: Option<String>,
    pub content_html: Option<String>,
    pub image_path: Option<String>,
    pub mime: Option<String>,
    pub byte_size: i64,
    pub content_hash: String,
    pub source_app: Option<String>,
    pub is_pinned: bool,
    pub captured_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryQuery {
    pub text: Option<String>,
    pub kind: Option<ItemKind>,
    pub pinned_only: bool,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}
