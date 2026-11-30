use super::export::html::{render as render_html, HtmlExporter};
use super::export::pdf::PdfExporter;
use super::export::{ExportContext, Exporter};
use crate::compose::service::ComposeService;
use crate::compose::types::{Block, BlockType, Page};
use crate::db::block_source_repo::NewBlockSource;
use crate::error::{AppError, AppResult};
use crate::library::service::LibraryService;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// 唯一连接 library 与 compose 的模块；同时承担序列化导出。
#[derive(Clone)]
pub struct BridgeService {
    library: LibraryService,
    compose: ComposeService,
    app_data_dir: PathBuf,
}

impl BridgeService {
    pub fn new(pool: sqlx::SqlitePool, app_data_dir: PathBuf) -> Self {
        Self {
            library: LibraryService::new(pool.clone()),
            compose: ComposeService::new(pool),
            app_data_dir,
        }
    }

    fn ctx(&self) -> ExportContext {
        ExportContext {
            app_data_dir: self.app_data_dir.clone(),
        }
    }

    pub async fn page(&self, page_id: i64) -> AppResult<Page> {
        self.compose.get_page(page_id).await
    }

    pub async fn list_blocks(&self, page_id: i64) -> AppResult<Vec<Block>> {
        self.compose.list_blocks(page_id).await
    }

    /// 素材快照 -> 独立块，并记录溯源。清理素材库不会影响已插入的块。
    pub async fn insert_item_as_block(&self, item_id: i64, page_id: i64) -> AppResult<Block> {
        let item = self.library.get(item_id).await?;
        self.compose.get_page(page_id).await?;

        let (kind, content_text, image_path) = match item.kind {
            crate::library::types::ItemKind::Image => {
                let relative = item.image_path.as_deref().ok_or_else(|| {
                    AppError::Invalid("图片素材缺少资源文件".into())
                })?;
                (
                    BlockType::Image,
                    None,
                    Some(self.copy_block_image(relative).await?),
                )
            }
            crate::library::types::ItemKind::Text | crate::library::types::ItemKind::Html => {
                let text = item
                    .content_text
                    .clone()
                    .or_else(|| item.content_html.clone())
                    .ok_or_else(|| AppError::Invalid("素材没有可插入的文本".into()))?;
                (BlockType::Text, Some(text), None)
            }
        };

        let block = self
            .compose
            .create_block(page_id, kind, content_text, image_path)
            .await?;

        self.compose
            .record_block_source(NewBlockSource {
                block_id: block.id,
                clipboard_item_id: Some(item.id),
                source_kind: item.kind.as_str().to_string(),
                source_hash: item.content_hash.clone(),
                source_captured_at: item.captured_at,
            })
            .await?;
        Ok(block)
    }

    /// 粘贴即插入：直接读取系统剪贴板内容，作为块插入页面，不经过素材库。
    /// 文字优先，其次图片。图片落到 blocks 资产目录。
    pub async fn paste_clipboard_as_block(&self, page_id: i64) -> AppResult<Block> {
        self.compose.get_page(page_id).await?;

        // arboard 句柄不是 Send，限定在代码块内读取，避免跨 await。
        let pasted = {
            let mut clipboard = arboard::Clipboard::new()
                .map_err(|e| AppError::Clipboard(e.to_string()))?;
            if let Ok(text) = clipboard.get_text() {
                if !text.trim().is_empty() {
                    Some(text)
                } else {
                    None
                }
            } else {
                None
            }
        };

        if let Some(text) = pasted {
            return self
                .compose
                .create_block(page_id, BlockType::Text, Some(text), None)
                .await;
        }

        // 文字为空则取图片
        let image_png = {
            let mut clipboard = arboard::Clipboard::new()
                .map_err(|e| AppError::Clipboard(e.to_string()))?;
            match clipboard.get_image() {
                Ok(image) => {
                    let raw = image.bytes.as_ref();
                    let rgba = image::RgbaImage::from_raw(
                        image.width as u32,
                        image.height as u32,
                        raw.to_vec(),
                    )
                    .ok_or_else(|| AppError::Clipboard("剪贴板图片尺寸无效".into()))?;
                    let dynamic = image::DynamicImage::ImageRgba8(rgba);
                    let mut png = Vec::new();
                    dynamic.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)?;
                    Some(png)
                }
                Err(_) => None,
            }
        };

        if let Some(png) = image_png {
            let relative = format!("assets/blocks/{}.png", Uuid::new_v4());
            let target = self.app_data_dir.join(&relative);
            if let Some(parent) = target.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            tokio::fs::write(&target, &png).await?;
            return self
                .compose
                .create_block(page_id, BlockType::Image, None, Some(relative))
                .await;
        }

        Err(AppError::Clipboard("剪贴板为空或内容不受支持".into()))
    }

    /// 把素材插入页面指定位置（index 为插入前的下标），返回最终块列表。
    pub async fn insert_item_at(
        &self,
        item_id: i64,
        page_id: i64,
        index: usize,
    ) -> AppResult<Vec<Block>> {
        let block = self.insert_item_as_block(item_id, page_id).await?;
        self.compose.reorder_block(page_id, block.id, index).await
    }

    async fn copy_block_image(&self, relative: &str) -> AppResult<String> {
        let source = self.app_data_dir.join(relative);
        let bytes = tokio::fs::read(&source).await?;
        let target_relative = format!("assets/blocks/{}.png", Uuid::new_v4());
        let target = self.app_data_dir.join(&target_relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&target, bytes).await?;
        Ok(target_relative.replace('\\', "/"))
    }

    /// 裁剪图片块：按比例居中裁剪，生成新图片并替换块的图片路径。
    /// ratio: "original" | "1:1" | "16:9" | "4:3" | "3:4"
    pub async fn crop_block_image(&self, block_id: i64, ratio: &str) -> AppResult<Block> {
        let block = self
            .compose
            .get_block(block_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{block_id}")))?;
        let has_image = block
            .image_path
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_image {
            return Err(AppError::Invalid("该块没有可裁剪的图片".into()));
        }
        let current = block
            .image_path
            .as_deref()
            .ok_or_else(|| AppError::Invalid("图片块缺少资源文件".into()))?;

        // 前端拿到的是绝对路径，这里统一解析：绝对路径直接用，相对路径基于 app_data_dir
        let source = {
            let p = Path::new(current);
            if p.is_absolute() {
                p.to_path_buf()
            } else {
                self.app_data_dir.join(p)
            }
        };
        let bytes = tokio::fs::read(&source).await?;
        let img = image::load_from_memory(&bytes)?;

        let dynamic = match ratio {
            "original" => img,
            "1:1" => crop_center(&img, 1.0, 1.0),
            "16:9" => crop_center(&img, 16.0, 9.0),
            "4:3" => crop_center(&img, 4.0, 3.0),
            "3:4" => crop_center(&img, 3.0, 4.0),
            other => return Err(AppError::Invalid(format!("不支持的裁剪比例: {other}"))),
        };

        let relative = format!("assets/blocks/{}.png", Uuid::new_v4());
        let target = self.app_data_dir.join(&relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let mut png = Vec::new();
        dynamic.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)?;
        tokio::fs::write(&target, &png).await?;

        self.compose
            .update_block_image(block_id, &relative.replace('\\', "/"))
            .await?;

        let mut updated = self
            .compose
            .get_block(block_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{block_id}")))?;
        updated.image_path = crate::db::absolute_asset(&self.app_data_dir, updated.image_path.as_deref());
        Ok(updated)
    }

    pub async fn export_html(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        HtmlExporter
            .export(&page, &blocks, output, &self.ctx())
            .await?;
        Ok(output.to_string_lossy().to_string())
    }

    pub async fn export_pdf(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        PdfExporter
            .export(&page, &blocks, output, &self.ctx())
            .await?;
        let mut target = output.to_path_buf();
        if target.extension().and_then(|s| s.to_str()) == Some("pdf") {
            target.set_extension("html");
        }
        Ok(target.to_string_lossy().to_string())
    }

    /// 把页面渲染成带格式的 HTML 写入系统剪贴板，可直接粘贴到微信 / Word。
    pub async fn copy_page_as_rich_text(&self, page_id: i64) -> AppResult<()> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        let full_html = render_html(&page, &blocks, &self.ctx()).await?;

        // 提取 body 内的片段作为 HTML 剪贴板内容，同时提供纯文本兜底
        let fragment = extract_body(&full_html);
        let plain = blocks
            .iter()
            .filter(|b| b.kind == BlockType::Text)
            .filter_map(|b| b.content_text.as_deref())
            .collect::<Vec<_>>()
            .join("\n\n");

        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
        if !fragment.is_empty() {
            clipboard
                .set_html(&fragment, Some(&plain))
                .map_err(|e| AppError::Clipboard(e.to_string()))?;
        } else {
            clipboard
                .set_text(plain)
                .map_err(|e| AppError::Clipboard(e.to_string()))?;
        }
        Ok(())
    }

    pub async fn copy_page_to_clipboard(&self, page_id: i64) -> AppResult<()> {
        let blocks = self.list_blocks(page_id).await?;
        let text = blocks
            .iter()
            .filter(|b| b.kind == BlockType::Text)
            .filter_map(|b| b.content_text.as_deref())
            .collect::<Vec<_>>()
            .join("\n\n");
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
        clipboard
            .set_text(text)
            .map_err(|e| AppError::Clipboard(e.to_string()))?;
        Ok(())
    }
}

/// 按目标宽高比居中裁剪，尽量取最大矩形。
fn crop_center(img: &image::DynamicImage, target_w: f64, target_h: f64) -> image::DynamicImage {
    let (w, h) = (img.width(), img.height());
    let target_ratio = target_w / target_h;
    let current_ratio = w as f64 / h as f64;

    let (crop_w, crop_h) = if current_ratio > target_ratio {
        // 图更宽：以高为准，裁宽度
        let ch = h;
        let cw = (h as f64 * target_ratio).round() as u32;
        (cw.max(1), ch)
    } else {
        // 图更高：以宽为准，裁高度
        let cw = w;
        let ch = (w as f64 / target_ratio).round() as u32;
        (cw, ch.max(1))
    };

    let x = (w.saturating_sub(crop_w)) / 2;
    let y = (h.saturating_sub(crop_h)) / 2;
    img.crop_imm(x, y, crop_w, crop_h)
}

/// 从完整 HTML 文档中提取 body 内的片段，作为剪贴板的 HTML 内容。
fn extract_body(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<body").and_then(|i| lower[i..].find('>').map(|j| i + j + 1));
    let end = lower.find("</body>");
    match (start, end) {
        (Some(s), Some(e)) if s <= e => html[s..e].trim().to_string(),
        _ => html.trim().to_string(),
    }
}
