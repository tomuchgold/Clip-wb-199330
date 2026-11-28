use crate::compose::types::BlockType;
use crate::error::{AppError, AppResult};

/// MVP 块类型校验：富文本/Markdown 后续再扩展。
pub fn validate(kind: BlockType, text: Option<&str>, image_path: Option<&str>) -> AppResult<()> {
    match kind {
        BlockType::Text => {
            if text.map(|s| s.trim().is_empty()).unwrap_or(true) {
                return Err(AppError::Invalid("文本块内容不能为空".into()));
            }
            if image_path.is_some() {
                return Err(AppError::Invalid("文本块不能携带图片路径".into()));
            }
        }
        BlockType::Image => {
            if image_path.map(|s| s.trim().is_empty()).unwrap_or(true) {
                return Err(AppError::Invalid("图片块缺少图片资源".into()));
            }
            if text.is_some() {
                return Err(AppError::Invalid("图片块不能携带文本内容".into()));
            }
        }
        BlockType::Divider => {
            if text.is_some() || image_path.is_some() {
                return Err(AppError::Invalid("分隔线不能携带内容".into()));
            }
        }
    }
    Ok(())
}
