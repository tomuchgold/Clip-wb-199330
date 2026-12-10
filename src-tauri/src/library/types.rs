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
#[serde(rename_all = "camelCase", default)]
pub struct LibraryQuery {
    pub text: Option<String>,
    pub kind: Option<ItemKind>,
    pub pinned_only: bool,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 前端 library_list 只传 { limit: N }，缺 pinnedOnly 等非 Option 字段。
    /// 必须能反序列化，否则 load() 每次失败、重启后原料列表为空。
    #[test]
    fn library_query_accepts_partial_front_end_payload() {
        let q: LibraryQuery = serde_json::from_str(r#"{"limit":2000}"#).unwrap();
        assert_eq!(q.limit, Some(2000));
        assert!(!q.pinned_only);
        assert!(q.text.is_none());
        assert!(q.kind.is_none());
        assert!(q.offset.is_none());
    }

    /// 前端 store 传的是 camelCase 的 pinnedOnly
    #[test]
    fn library_query_accepts_camel_case_pinned_only() {
        let q: LibraryQuery = serde_json::from_str(r#"{"pinnedOnly":true,"limit":50}"#).unwrap();
        assert!(q.pinned_only);
        assert_eq!(q.limit, Some(50));
    }
}
