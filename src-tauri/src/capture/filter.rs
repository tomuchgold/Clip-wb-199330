use crate::error::{AppError, AppResult};

pub const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

pub fn text_ok(text: &str) -> bool {
    let trimmed = text.trim();
    !trimmed.is_empty() && trimmed.as_bytes().len() <= MAX_TEXT_BYTES
}

pub fn image_ok(bytes: &[u8]) -> AppResult<bool> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Ok(false);
    }
    if image::guess_format(bytes).is_err() {
        return Ok(false);
    }
    let image = image::load_from_memory(bytes).map_err(AppError::Image)?;
    Ok(image.width() > 1 && image.height() > 1)
}
