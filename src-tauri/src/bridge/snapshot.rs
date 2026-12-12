use super::export::docx::DocxExporter;
use super::export::html::{render as render_html, HtmlExporter};
use super::export::pdf::PdfExporter;
use super::export::{ExportContext, Exporter};
use crate::compose::service::ComposeService;
use crate::compose::types::{Block, BlockType, Page};
use crate::db::block_source_repo::NewBlockSource;
use crate::error::{AppError, AppResult};
use crate::library::service::LibraryService;
use base64::{engine::general_purpose::STANDARD, Engine as _};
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
                let relative = item
                    .image_path
                    .as_deref()
                    .ok_or_else(|| AppError::Invalid("图片素材缺少资源文件".into()))?;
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
            let mut clipboard =
                arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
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
            let mut clipboard =
                arboard::Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?;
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
                    dynamic
                        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)?;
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

    /// 一键按顺序批量插入：按传入 id 顺序逐个追加到页面末尾，保持原料顺序。
    /// 单条失败不中断整批（例如素材被删），最后返回成功插入的块。
    pub async fn insert_items_in_order(
        &self,
        item_ids: Vec<i64>,
        page_id: i64,
    ) -> AppResult<Vec<Block>> {
        self.compose.get_page(page_id).await?;
        let mut inserted = Vec::new();
        for id in item_ids {
            match self.insert_item_as_block(id, page_id).await {
                Ok(block) => inserted.push(block),
                Err(err) => eprintln!("[clip199] 批量插入原料 {} 失败，已跳过：{}", id, err),
            }
        }
        Ok(inserted)
    }

    /// 插入本地图片 / 音频 / 视频：文件复制进 app data，再建块。
    /// 音视频复用 Image 块（靠扩展名分流渲染），避免重建 blocks 表的类型约束。
    pub async fn insert_media(&self, page_id: i64, source: &str) -> AppResult<Block> {
        let src = Path::new(source);
        if !src.is_file() {
            return Err(AppError::Invalid(format!("文件不存在：{source}")));
        }
        let ext = src
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let allowed = [
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "mp3", "m4a", "wav", "ogg", "flac", "aac",
            "mp4", "webm", "mov", "m4v", "mkv", "avi",
        ];
        if !allowed.contains(&ext.as_str()) {
            return Err(AppError::Invalid(format!("不支持的媒体格式：.{ext}")));
        }
        let relative = format!("assets/media/{}.{}", Uuid::new_v4(), ext);
        let target = self.app_data_dir.join(&relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::copy(src, &target).await?;
        self.compose
            .create_block(
                page_id,
                BlockType::Image,
                None,
                Some(relative.replace('\\', "/")),
            )
            .await
    }

    /// 打开 clip199 导出的 HTML，还原成新页面（增量编辑）。
    pub async fn import_html(&self, source: &str) -> AppResult<Page> {
        let path = Path::new(source);
        let html = tokio::fs::read_to_string(path).await?;
        let fallback = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("导入页面")
            .to_string();
        let title = extract_tag_text(&html, "h1")
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or(fallback);
        let page = self.compose.create_page(&title).await?;

        for (kind, fragment) in split_exported_blocks(&html) {
            match kind {
                "divider" => {
                    self.compose
                        .create_block(page.id, BlockType::Divider, None, None)
                        .await?;
                }
                "text" => {
                    let (text, media) = html_to_markdown(&fragment);
                    let mut image_rel = None;
                    if let Some((ext, b64)) = media {
                        image_rel = Some(self.save_base64_asset(&ext, &b64).await?);
                    }
                    // 导出 HTML 的 .md-block 上带着背景图/背景色/对齐，导入时必须还原成块首指令，
                    // 否则“从本地打开”后背景图会彻底丢失。
                    let (bg, align) = extract_style_directives(&fragment);
                    let mut directives = String::new();
                    if let Some(background) = bg {
                        let value = if background.starts_with("data:image/") {
                            format!("asset:{}", self.save_background_asset(&background).await?)
                        } else {
                            background
                        };
                        directives.push_str(&format!("@bg {value}\n"));
                    }
                    if let Some(align) = align {
                        directives.push_str(&format!("@align {align}\n"));
                    }
                    if text.trim().is_empty() && image_rel.is_none() && directives.is_empty() {
                        continue;
                    }
                    let content = if directives.is_empty() && text.trim().is_empty() {
                        None
                    } else {
                        Some(format!("{directives}{text}"))
                    };
                    self.compose
                        .create_block(page.id, BlockType::Text, content, image_rel)
                        .await?;
                }
                _ => {
                    if let Some((ext, b64)) = first_media(&fragment) {
                        let rel = self.save_base64_asset(&ext, &b64).await?;
                        self.compose
                            .create_block(page.id, BlockType::Image, None, Some(rel))
                            .await?;
                    }
                }
            }
        }

        Ok(page)
    }

    /// 把 data URI 里的 base64 落成 app data 下的资源文件，返回相对路径。
    async fn save_base64_asset(&self, ext: &str, b64: &str) -> AppResult<String> {
        let bytes = STANDARD
            .decode(b64.trim())
            .map_err(|e| AppError::Invalid(format!("图片数据解析失败：{e}")))?;
        let relative = format!("assets/media/{}.{}", Uuid::new_v4(), ext);
        let target = self.app_data_dir.join(&relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&target, bytes).await?;
        Ok(relative.replace('\\', "/"))
    }

    /// 导入 HTML 时，把 .md-block 背景图 data URI 落成 app data 文件，
    /// 返回前端 convertFileSrc 可直接使用的绝对路径（与 asset_store_background 一致）。
    async fn save_background_asset(&self, data_uri: &str) -> AppResult<String> {
        let (ext, b64) = parse_data_uri(data_uri)
            .ok_or_else(|| AppError::Invalid("背景图片数据格式无效".into()))?;
        let bytes = STANDARD
            .decode(b64.trim())
            .map_err(|e| AppError::Invalid(format!("背景图片数据解析失败：{e}")))?;
        let relative = format!("assets/backgrounds/{}.{}", Uuid::new_v4(), ext);
        let target = self.app_data_dir.join(&relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&target, bytes).await?;
        Ok(target.to_string_lossy().replace('\\', "/"))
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
        updated.image_path =
            crate::db::absolute_asset(&self.app_data_dir, updated.image_path.as_deref());
        Ok(updated)
    }

    /// 保存前端画笔画布导出的 PNG（data URL），替换块上的图片。
    pub async fn save_block_image_data(&self, block_id: i64, data_url: &str) -> AppResult<Block> {
        let payload = data_url
            .split_once(',')
            .map(|(_, b)| b)
            .ok_or_else(|| AppError::Invalid("图片数据格式不正确".into()))?;
        let bytes = STANDARD
            .decode(payload.trim())
            .map_err(|e| AppError::Invalid(format!("图片数据解码失败: {e}")))?;

        // 统一重编码为 PNG，顺便把坏数据挡在外面
        let img = image::load_from_memory(&bytes)
            .map_err(|e| AppError::Invalid(format!("图片内容无法识别: {e}")))?;
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)?;

        let relative = format!("assets/blocks/{}.png", Uuid::new_v4());
        let target = self.app_data_dir.join(&relative);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&target, &png).await?;

        self.compose
            .update_block_image(block_id, &relative.replace('\\', "/"))
            .await?;

        let mut updated = self
            .compose
            .get_block(block_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("块 #{block_id}")))?;
        updated.image_path =
            crate::db::absolute_asset(&self.app_data_dir, updated.image_path.as_deref());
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

    /// 全部导出：把每个页面导出为单独 HTML（命名与单页导出一致），
    /// 并生成一个 index.html 索引页。output_dir 需已存在。
    /// 返回 (索引文件路径, 导出的文件名列表)。
    pub async fn export_all_html(
        &self,
        output_dir: &Path,
        stamp: &str,
    ) -> AppResult<(String, Vec<String>)> {
        tokio::fs::create_dir_all(output_dir).await?;
        let pages = self.compose.list_pages().await?;
        // (文件名, 标题, 搜索用纯文本)
        let mut entries: Vec<(String, String, String)> = Vec::new();

        for page in &pages {
            let file_name = format!(
                "{}-clip19933027884-{}.html",
                stamp,
                safe_file_name(&page.title)
            );
            let out = output_dir.join(&file_name);
            let blocks = self.list_blocks(page.id).await?;
            // 汇总正文纯文本，供 index 内嵌搜索（file:// 下无法 fetch 本地文件）
            let mut text_parts = Vec::new();
            for block in &blocks {
                if matches!(block.kind, BlockType::Text) {
                    if let Some(t) = block.content_text.as_deref() {
                        let plain = plain_text_of(t);
                        if !plain.is_empty() {
                            text_parts.push(plain);
                        }
                    }
                }
            }
            let search_text = text_parts.join("\n");
            HtmlExporter
                .export(page, &blocks, &out, &self.ctx())
                .await?;
            entries.push((file_name, page.title.clone(), search_text));
        }

        // 构造内嵌搜索索引 JSON：[{file,title,text,words}]
        let index_rows: Vec<serde_json::Value> = entries
            .iter()
            .map(|(file, title, text)| {
                serde_json::json!({
                    "file": file,
                    "title": title,
                    "text": text,
                    "words": text.chars().count(),
                })
            })
            .collect();
        let data_json = serde_json::to_string(&index_rows).unwrap_or_else(|_| "[]".into());
        // 防止内容里的 </script> 提前闭合脚本标签
        let data_json = data_json.replace("</", "<\\/");

        let index_path = output_dir.join("index.html");
        let template = include_str!("export/templates/index_template.html");
        let html = template.replace("/*__DATA__*/", &data_json);
        tokio::fs::write(&index_path, html.as_bytes()).await?;

        let mut names: Vec<String> = entries.into_iter().map(|(f, _, _)| f).collect();
        names.push("index.html".to_string());
        Ok((index_path.to_string_lossy().to_string(), names))
    }

    /// 导出幻灯片工具文件夹：当前页每块一张幻灯片。
    pub async fn export_slideshow_tool(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        super::export::slideshow::export_tool(&page, &blocks, &self.ctx(), output).await?;
        Ok(output.to_string_lossy().to_string())
    }

    pub async fn export_docx(&self, page_id: i64, output: &Path) -> AppResult<String> {
        let page = self.page(page_id).await?;
        let blocks = self.list_blocks(page_id).await?;
        DocxExporter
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
        // 剪贴板场景无输出目录，超标音视频跳过（不生成外链文件）
        let full_html = render_html(&page, &blocks, &self.ctx(), None).await?;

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
    let start = lower
        .find("<body")
        .and_then(|i| lower[i..].find('>').map(|j| i + j + 1));
    let end = lower.find("</body>");
    match (start, end) {
        (Some(s), Some(e)) if s <= e => html[s..e].trim().to_string(),
        _ => html.trim().to_string(),
    }
}

// ---------- HTML 反解析（导入自己导出的文档） ----------

const BLOCK_MARKS: [(&str, &str); 4] = [
    ("text", "class=\"block text\""),
    ("image", "class=\"block image\""),
    ("audio", "class=\"block audio\""),
    ("divider", "class=\"block divider\""),
];

/// 按导出时的块标记把文档切成若干片段。
fn split_exported_blocks(html: &str) -> Vec<(&'static str, String)> {
    let mut hits: Vec<(usize, &'static str)> = Vec::new();
    for (kind, mark) in BLOCK_MARKS {
        let mut from = 0;
        while let Some(pos) = html[from..].find(mark) {
            let abs = from + pos;
            hits.push((abs, kind));
            from = abs + mark.len();
        }
    }
    hits.sort_by_key(|h| h.0);

    let mut out = Vec::new();
    for (i, (pos, kind)) in hits.iter().enumerate() {
        let end = hits
            .get(i + 1)
            .map(|(p, _)| *p)
            .unwrap_or_else(|| html.find("</main>").unwrap_or(html.len()));
        if *pos >= end {
            continue;
        }
        out.push((*kind, html[*pos..end].to_string()));
    }
    out
}

/// 取第一个指定标签的纯文本内容（用于页面标题）。
fn extract_tag_text(html: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start = html.find(&open)?;
    let gt = html[start..].find('>')? + start;
    let close = format!("</{tag}>");
    let end = html[gt..].find(&close)? + gt;
    Some(unescape_html(&html[gt + 1..end]))
}

/// 从片段里取出第一个 data URI：(扩展名, base64)。
fn first_media(fragment: &str) -> Option<(String, String)> {
    let pos = fragment.find("src=\"data:")? + 5;
    let quote_end = fragment[pos..].find('"')? + pos;
    parse_data_uri(&fragment[pos..quote_end])
}

/// `data:image/png;base64,xxxx` → ("png", "xxxx")
fn parse_data_uri(uri: &str) -> Option<(String, String)> {
    let rest = uri.strip_prefix("data:")?;
    let comma = rest.find(',')?;
    let meta = &rest[..comma];
    let payload = &rest[comma + 1..];
    if !meta.contains("base64") {
        return None;
    }
    let mime = meta.split(';').next().unwrap_or("");
    let ext = match mime.trim() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/mp4" | "audio/m4a" | "audio/x-m4a" => "m4a",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/ogg" => "ogg",
        "audio/flac" => "flac",
        "audio/aac" => "aac",
        _ => "png",
    };
    Some((ext.to_string(), payload.to_string()))
}

/// 从导出 HTML 的 .md-block 容器上还原块首指令：背景图 / 背景色 / 渐变 / 对齐。
/// 导出端 render_markdown 把 @bg / @align 写在这个容器的 style 上；
/// 之前导入端完全忽略它，导致本地打开导出的 HTML 后背景图丢失。
fn extract_style_directives(fragment: &str) -> (Option<String>, Option<String>) {
    let Some(mark) = fragment.find("class=\"md-block\"") else {
        return (None, None);
    };
    let Some(start) = fragment[..mark].rfind('<') else {
        return (None, None);
    };
    let Some(end_rel) = fragment[mark..].find('>') else {
        return (None, None);
    };
    let tag = &fragment[start..mark + end_rel + 1];
    let Some(style) = attr_value(tag, "style") else {
        return (None, None);
    };
    let style = unescape_html(&style);
    let mut bg = None;
    let mut align = None;

    // data URI 自身含分号（data:image/png;base64,...），不能按 ';' 粗暴拆分整条 style。
    // 先在完整字符串里定位 background-image，再按 url(...) 的右括号收口。
    if let Some(pos) = style.find("background-image:") {
        let v = style[pos + "background-image:".len()..].trim_start();
        if let Some(rest) = v.strip_prefix("url(") {
            if let Some(close) = rest.find(')') {
                let url = rest[..close].trim().trim_matches(|c| c == '\'' || c == '"');
                if url.starts_with("data:image/")
                    || url.starts_with("http://")
                    || url.starts_with("https://")
                {
                    bg = Some(url.to_string());
                }
            }
        } else if v.starts_with("linear-gradient(")
            || v.starts_with("radial-gradient(")
            || v.starts_with("conic-gradient(")
        {
            let end = v.find(';').unwrap_or(v.len());
            bg = Some(v[..end].trim().to_string());
        }
    }

    for decl in style.split(';') {
        let decl = decl.trim();
        if let Some(v) = decl.strip_prefix("background-color:") {
            let v = v.trim();
            if v.starts_with('#') {
                bg = Some(v.to_string());
            }
        } else if let Some(v) = decl.strip_prefix("text-align:") {
            let v = v.trim();
            if matches!(v, "left" | "center" | "right" | "justify") {
                align = Some(v.to_string());
            }
        }
    }
    (bg, align)
}

/// 把导出的 HTML 片段反向还原成轻量 Markdown，同时抽出内嵌图片。
fn html_to_markdown(fragment: &str) -> (String, Option<(String, String)>) {
    let mut out = String::new();
    let mut media = None;
    let mut rest = fragment;

    while let Some(lt) = rest.find('<') {
        // 表格整块处理：转成 Markdown 表格（含分隔行），避免逐标签拼坏
        if rest[lt..].starts_with("<table") {
            if let Some(end_rel) = rest[lt..].find("</table>") {
                let end = lt + end_rel + "</table>".len();
                out.push_str("\n");
                out.push_str(&html_table_to_markdown(&rest[lt..end]));
                out.push_str("\n");
                rest = &rest[end..];
                continue;
            }
        }
        let text = &rest[..lt];
        if !text.trim().is_empty() {
            out.push_str(&unescape_html(text));
        }
        let gt = match rest[lt..].find('>') {
            Some(p) => lt + p,
            None => break,
        };
        let tag = rest[lt + 1..gt].trim().to_string();
        rest = &rest[gt + 1..];

        let name = tag
            .trim_start_matches('/')
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_string();
        let closing = tag.starts_with('/');

        match name.as_str() {
            "h3" if !closing => out.push_str("\n### "),
            "h2" if !closing => out.push_str("\n## "),
            "p" if !closing => out.push('\n'),
            "li" if !closing => out.push_str("\n- "),
            "blockquote" if !closing => out.push_str("\n> "),
            "strong" => out.push_str("**"),
            "em" => out.push_str("*"),
            "u" => out.push_str("__"),
            "s" | "del" => out.push_str("~~"),
            "mark" => out.push_str("=="),
            "span" if !closing => {
                // 样式段：把 style 里的 font-size / color / font-family 还原成 {…}…{/}
                if let Some(style) = attr_value(&tag, "style") {
                    let mut spec = Vec::new();
                    for decl in style.split(';') {
                        let decl = decl.trim();
                        if let Some(v) = decl.strip_prefix("font-size:") {
                            if let Ok(px) = v.trim_end_matches("px").parse::<f64>() {
                                spec.push(format!("size:{}", px));
                            }
                        } else if let Some(v) = decl.strip_prefix("color:") {
                            spec.push(format!("color:{}", v.trim()));
                        } else if let Some(v) = decl.strip_prefix("font-family:") {
                            let f = v.trim().trim_matches('\'');
                            spec.push(format!("font:{}", f));
                        }
                    }
                    if !spec.is_empty() {
                        out.push('{');
                        out.push_str(&spec.join(";"));
                        out.push('}');
                    }
                }
            }
            "span" if closing => {
                if out.contains('{') {
                    // 只在最近一个样式段之后闭合，避免误伤普通花括号文本
                    if let Some(pos) = out.rfind('{') {
                        if !out[pos..].contains('}') {
                            out.push_str("{/}");
                        }
                    }
                }
            }
            "br" => out.push('\n'),
            "img" if !closing => {
                if media.is_none() {
                    if let Some(src) = attr_value(&tag, "src") {
                        media = parse_data_uri(&src);
                    }
                }
            }
            "pre" if !closing => {
                if let Some(end) = rest.find("</pre>") {
                    let inner = &rest[..end];
                    let code = unescape_html(&strip_tags(inner));
                    out.push_str("\n```\n");
                    out.push_str(code.trim_end_matches('\n'));
                    out.push_str("\n```\n");
                    rest = &rest[end + "</pre>".len()..];
                }
            }
            _ => {}
        }
    }

    // 收尾：压缩空行、去掉行尾空格
    let cleaned = out
        .lines()
        .map(|l| l.trim_end())
        .collect::<Vec<_>>()
        .join("\n");
    let trimmed = cleaned.trim_matches('\n').trim().to_string();
    (trimmed, media)
}

/// 把 HTML 表格整块还原成 Markdown 表格（含 --- 分隔行）。
fn html_table_to_markdown(table: &str) -> String {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut rest = table;
    while let Some(tr_pos) = rest.find("<tr") {
        let after_open = &rest[tr_pos..];
        let gt = match after_open.find('>') {
            Some(p) => p,
            None => break,
        };
        let tr_end = match after_open.find("</tr>") {
            Some(p) => p,
            None => break,
        };
        let row_html = &after_open[gt + 1..tr_end];
        let mut cells = Vec::new();
        let mut cell_rest = row_html;
        while let Some(td_pos) = cell_rest.find(|c| c == '<') {
            let frag = &cell_rest[td_pos..];
            let name = if frag.starts_with("<th") {
                "th"
            } else if frag.starts_with("<td") {
                "td"
            } else {
                cell_rest = &frag[1..];
                continue;
            };
            let open_gt = match frag.find('>') {
                Some(p) => p,
                None => break,
            };
            let close = format!("</{}>", name);
            let close_pos = match frag.find(&close) {
                Some(p) => p,
                None => break,
            };
            let inner = &frag[open_gt + 1..close_pos];
            cells.push(unescape_html(&strip_tags(inner)).trim().to_string());
            cell_rest = &frag[close_pos + close.len()..];
        }
        rows.push(cells);
        rest = &after_open[tr_end + "</tr>".len()..];
    }
    if rows.is_empty() {
        return String::new();
    }
    // 还原成 TSV：导出的 HTML 表格再导入时，仍是「点格子直接编辑」的真表格
    let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    let mut out = String::new();
    for (i, row) in rows.iter().enumerate() {
        let mut cells: Vec<String> = row.clone();
        while cells.len() < cols {
            cells.push(String::new());
        }
        out.push_str(&cells.join("\t"));
        if i + 1 < rows.len() {
            out.push('\n');
        }
    }
    out
}

/// 从标签字符串里取属性值。
fn attr_value(tag: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let pos = tag.find(&needle)? + needle.len();
    let end = tag[pos..].find('"')? + pos;
    Some(tag[pos..end].to_string())
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut inside = false;
    for ch in s.chars() {
        match ch {
            '<' => inside = true,
            '>' => inside = false,
            c if !inside => out.push(c),
            _ => {}
        }
    }
    out
}

fn unescape_html(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// 把页面标题转成安全文件名：去掉系统禁用字符、压缩空白、限长。
fn safe_file_name(title: &str) -> String {
    let cleaned = title
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' => ' ',
            _ => c,
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "未命名".to_string()
    } else {
        trimmed.chars().take(40).collect()
    }
}

/// 把 Markdown 文本转成用于搜索索引/摘要的纯文本：去掉块首指令、标题标记、
/// 列表符号、行内样式标记与代码块围栏，保留可读文字。
fn plain_text_of(text: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut in_code = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code || t.starts_with("@bg ") || t.starts_with("@align ") {
            continue;
        }
        let mut s = t
            .trim_start_matches("### ")
            .trim_start_matches("## ")
            .trim_start_matches("# ")
            .trim_start_matches("> ")
            .trim_start_matches("- ")
            .to_string();
        // 行内样式段 {spec}body{/} → body
        while let Some(open) = s.find('{') {
            let after = &s[open + 1..];
            let close_spec = match after.find('}') { Some(p) => p, None => break };
            let after_body = &after[close_spec + 1..];
            let close_mark = match after_body.find("{/}") { Some(p) => p, None => break };
            let body = after_body[..close_mark].to_string();
            s = format!("{}{}{}", &s[..open], body, &after_body[close_mark + 3..]);
        }
        for mark in ["**", "__", "~~", "==", "`"] {
            s = s.replace(mark, "");
        }
        if !s.trim().is_empty() {
            out.push(s.trim().to_string());
        }
    }
    out.join("\n")
}

/// HTML 文本节点转义
fn html_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// HTML 属性值转义（含引号）
fn html_attr(s: &str) -> String {
    html_text(s).replace('"', "&quot;").replace('\'', "&#39;")
}

#[cfg(test)]
mod import_tests {
    use super::*;

    const DOC: &str = r#"<main class="page"><h1>周报</h1><div class="block text"><h2>小结</h2><p>正文<strong>重点</strong></p><ul><li>甲</li><li>乙</li></ul></div><figure class="block image"><img src="data:image/png;base64,QUJD" alt="图片"></figure><hr class="block divider"></main>"#;

    #[test]
    fn splits_blocks() {
        let parts = split_exported_blocks(DOC);
        assert_eq!(parts.len(), 3, "应切成文字/图片/分隔线三块");
        assert_eq!(parts[0].0, "text");
        assert_eq!(parts[1].0, "image");
        assert_eq!(parts[2].0, "divider");
    }

    #[test]
    fn text_back_to_markdown() {
        let parts = split_exported_blocks(DOC);
        let (md, media) = html_to_markdown(&parts[0].1);
        assert!(md.contains("## 小结"), "标题应还原为 ## : {md}");
        assert!(md.contains("正文**重点**"), "粗体应还原: {md}");
        assert!(
            md.contains("- 甲") && md.contains("- 乙"),
            "列表应还原: {md}"
        );
        assert!(media.is_none());
    }

    #[test]
    fn extracts_media() {
        let parts = split_exported_blocks(DOC);
        let media = first_media(&parts[1].1).expect("应识别出内嵌图片");
        assert_eq!(media.0, "png");
        assert_eq!(media.1, "QUJD");
    }

    #[test]
    fn reads_title() {
        assert_eq!(extract_tag_text(DOC, "h1").as_deref(), Some("周报"));
    }

    #[test]
    fn roundtrip_rich_text_and_table() {
        let doc = r#"<div class="block text"><h2>标题</h2><p>这是<strong>粗</strong><em>斜</em><u>下划线</u><s>删除线</s></p><p><span style="font-size:24px;color:#e11d48;font-family:'楷体'">红色大字</span></p><table class="md-table"><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>"#;
        let (md, media) = html_to_markdown(doc);
        assert!(md.contains("## 标题"), "{md}");
        assert!(md.contains("**粗**") && md.contains("*斜*"), "{md}");
        assert!(
            md.contains("__下划线__") && md.contains("~~删除线~~"),
            "{md}"
        );
        assert!(
            md.contains("size:24") && md.contains("color:#e11d48"),
            "{md}"
        );
        // 表格还原为 TSV，重新打开就是可点格子的真表格
        assert!(md.contains("A\tB") && md.contains("1\t2"), "表格: {md}");
        assert!(media.is_none());
    }

    #[test]
    fn exported_block_style_is_restored() {
        let doc = r#"<div class="block text"><div class="md-block" style="background-image:url('data:image/png;base64,AAAA');background-size:cover;text-align:center"><p>带背景</p></div></div>"#;
        let (bg, align) = extract_style_directives(doc);
        assert_eq!(bg.as_deref(), Some("data:image/png;base64,AAAA"));
        assert_eq!(align.as_deref(), Some("center"));

        let (text, media) = html_to_markdown(doc);
        assert!(text.contains("带背景"));
        assert!(media.is_none(), "背景图不应被误当成正文图片抽出");
    }

    #[test]
    fn plain_text_strips_markdown_and_directives() {
        let src = "@bg asset:xxx.png\n@align center\n# 大标题\n**粗体** 与 `代码` {color:#f00}红字{/}\n- 列表项\n```\n代码块内容\n```\n> 引用一句";
        let plain = plain_text_of(src);
        assert!(plain.contains("大标题"), "{plain}");
        assert!(plain.contains("粗体") && plain.contains("代码") && plain.contains("红字"), "{plain}");
        assert!(plain.contains("列表项") && plain.contains("引用一句"), "{plain}");
        // 指令行、代码块内容不该进摘要
        assert!(!plain.contains("@bg") && !plain.contains("@align"), "{plain}");
        assert!(!plain.contains("代码块内容"), "{plain}");
    }

    #[test]
    fn index_template_has_search_assets() {
        let tpl = include_str!("export/templates/index_template.html");
        // 搜索功能所需的元素与数据占位
        assert!(tpl.contains("id=\"q\""), "缺少搜索框");
        assert!(tpl.contains("id=\"note-data\""), "缺少内嵌数据脚本");
        assert!(tpl.contains("/*__DATA__*/"), "缺少数据占位符");
        assert!(tpl.contains("renderGrid") && tpl.contains("<mark>"), "缺少搜索高亮渲染");
        assert!(tpl.contains("sidebar") && tpl.contains("grid"), "缺少笔记软件式布局");
    }
}
