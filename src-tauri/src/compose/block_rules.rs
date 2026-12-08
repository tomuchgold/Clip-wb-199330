use crate::compose::types::BlockType;
use crate::error::{AppError, AppResult};

/// MVP 块类型校验：富文本/Markdown 后续再扩展。
pub fn validate(kind: BlockType, text: Option<&str>, image_path: Option<&str>) -> AppResult<()> {
    match kind {
        BlockType::Text => {
            // 文本块允许空内容：空页面「点这里直接开写」要先建一个空块再进入编辑态，
            // 用户失焦时若仍为空，前端会调用 onDeleteEmpty 删掉它（见 TextBlock.commit）。
            // 这里不再要求 trim 后非空，否则空格/空串都会被拒，点击开写永远无效。
            // 文本块允许附带一张图片（图文块），用于图文合并场景。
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_block_allows_empty_content() {
        // 空页面点卡片直接开写：先建空块再进入编辑态，必须允许。
        assert!(validate(BlockType::Text, Some(""), None).is_ok());
        assert!(validate(BlockType::Text, None, None).is_ok());
        // 空格占位同样允许（虽然前端已不再用空格）。
        assert!(validate(BlockType::Text, Some(" "), None).is_ok());
    }

    #[test]
    fn image_and_divider_still_validated() {
        assert!(validate(BlockType::Image, None, Some("assets/a.png")).is_ok());
        assert!(validate(BlockType::Image, None, None).is_err());
        assert!(validate(BlockType::Divider, None, None).is_ok());
        assert!(validate(BlockType::Divider, Some("x"), None).is_err());
    }
}
