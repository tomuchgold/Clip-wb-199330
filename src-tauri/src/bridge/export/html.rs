use super::{ExportContext, Exporter};
use crate::compose::types::{Block, BlockType, Page};
use crate::error::AppResult;
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use maud::{html, DOCTYPE};
use std::path::Path;

pub struct HtmlExporter;

/// 单个媒体内嵌上限：5MB（超过则跳过内嵌，避免 HTML 变成几十兆）
const MAX_INLINE_BYTES: u64 = 5 * 1024 * 1024;

fn mime_of(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        _ => "application/octet-stream",
    }
}

fn is_audio(ext: &str) -> bool {
    matches!(ext, "mp3" | "m4a" | "wav" | "ogg" | "flac" | "aac")
}

/// 媒体文件 → data URI。超过 5MB 返回 None（导出时只留占位说明）。
async fn media_data_uri(app_data_dir: &Path, relative: &str) -> AppResult<Option<String>> {
    if relative.is_empty() {
        return Ok(None);
    }
    let path = app_data_dir.join(relative);
    let meta = tokio::fs::metadata(&path).await?;
    if meta.len() > MAX_INLINE_BYTES {
        return Ok(None);
    }
    let ext = Path::new(relative)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = tokio::fs::read(&path).await?;
    Ok(Some(format!(
        "data:{};base64,{}",
        mime_of(&ext),
        STANDARD.encode(bytes)
    )))
}

/// 把页面序列化为内嵌图片的完整 HTML 文档。
pub async fn render(page: &Page, blocks: &[Block], ctx: &ExportContext) -> AppResult<String> {
    let mut images = Vec::with_capacity(blocks.len());
    for block in blocks {
        if block.image_path.as_deref().map(|p| !p.is_empty()).unwrap_or(false) {
            images.push(
                media_data_uri(&ctx.app_data_dir, block.image_path.as_deref().unwrap_or("")).await?,
            );
        } else {
            images.push(None);
        }
    }

    let title = &page.title;
    let markup = html! {
        (DOCTYPE);
        html lang="zh-CN" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) };
                style { (include_str!("templates/export.css")) }
            }
            body {
                main class="page" {
                    h1 { (title) };
                    @for (block, image) in blocks.iter().zip(images.iter()) {
                        @match block.kind {
                            BlockType::Text => div class="block text" {
                                (maud::PreEscaped(render_markdown(block.content_text.as_deref().unwrap_or(""))))
                                @if let Some(src) = image {
                                    @if is_audio_path(block.image_path.as_deref()) {
                                        audio class="block audio" controls src=(src) {}
                                    } @else {
                                        figure class="block image" {
                                            img src=(src) alt="图片";
                                        }
                                    }
                                }
                            },
                            BlockType::Image => {
                                @if let Some(src) = image {
                                    @if is_audio_path(block.image_path.as_deref()) {
                                        div class="block audio-wrap" {
                                            audio class="block audio" controls src=(src) {}
                                        }
                                    } @else {
                                        figure class="block image" {
                                            img src=(src) alt="图片";
                                        }
                                    }
                                } @else if block.image_path.is_some() {
                                    p class="block note" { "（媒体文件超过 5MB，未内嵌）" }
                                }
                            },
                            BlockType::Divider => hr class="block divider";
                        }
                    }
                }
            }
        }
    };
    Ok(markup.into_string())
}

/// 对文本做最小 HTML 转义，并对行内的 **粗体** 做简单渲染。
fn escape_inline(s: &str) -> String {
    let escaped = s
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;");
    // 简单行内粗体：**text**
    let mut out = String::with_capacity(escaped.len());
    let mut rest = escaped.as_str();
    while let Some(pos) = rest.find("**") {
        out.push_str(&rest[..pos]);
        rest = &rest[pos + 2..];
        if let Some(end) = rest.find("**") {
            out.push_str("<strong>");
            out.push_str(&rest[..end]);
            out.push_str("</strong>");
            rest = &rest[end + 2..];
        } else {
            out.push_str("**");
        }
    }
    out.push_str(rest);
    out
}

/// 把文本块内的轻量 Markdown 标记渲染为 HTML 片段。
/// 支持：#/##/### 标题、- 列表、> 引用、``` 代码块、**粗体**。
fn render_markdown(text: &str) -> String {
    if text.trim().is_empty() {
        return String::new();
    }
    let mut out = String::new();
    let lines: Vec<&str> = text.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // 代码块：``` 开始到下一个 ```
        if trimmed.starts_with("```") {
            let mut code = String::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code.push_str(lines[i]);
                code.push('\n');
                i += 1;
            }
            if i < lines.len() {
                i += 1; // 跳过结束 ```
            }
            out.push_str("<pre><code>");
            out.push_str(&escape_inline(&code));
            out.push_str("</code></pre>");
            continue;
        }

        if trimmed.starts_with("### ") {
            out.push_str("<h3>");
            out.push_str(&escape_inline(trimmed.trim_start_matches("### ")));
            out.push_str("</h3>");
        } else if trimmed.starts_with("## ") {
            out.push_str("<h2>");
            out.push_str(&escape_inline(trimmed.trim_start_matches("## ")));
            out.push_str("</h2>");
        } else if trimmed.starts_with("# ") {
            out.push_str("<h2>");
            out.push_str(&escape_inline(trimmed.trim_start_matches("# ")));
            out.push_str("</h2>");
        } else if trimmed.starts_with("> ") {
            out.push_str("<blockquote>");
            out.push_str(&escape_inline(trimmed.trim_start_matches("> ")));
            out.push_str("</blockquote>");
        } else if trimmed == "-" || trimmed.starts_with("- ") {
            // 连续的 - 行合并为一个 ul
            let mut items = Vec::new();
            while i < lines.len() {
                let t = lines[i].trim();
                if t == "-" || t.starts_with("- ") {
                    items.push(t.trim_start_matches('-').trim_start());
                    i += 1;
                } else {
                    break;
                }
            }
            out.push_str("<ul>");
            for item in items {
                out.push_str("<li>");
                out.push_str(&escape_inline(item));
                out.push_str("</li>");
            }
            out.push_str("</ul>");
            continue;
        } else if !trimmed.is_empty() {
            out.push_str("<p>");
            out.push_str(&escape_inline(line));
            out.push_str("</p>");
        }
        i += 1;
    }
    out
}

#[async_trait]
impl Exporter for HtmlExporter {
    fn name(&self) -> &'static str {
        "html"
    }

    async fn export(
        &self,
        page: &Page,
        blocks: &[Block],
        output: &Path,
        ctx: &ExportContext,
    ) -> AppResult<()> {
        if let Some(parent) = output.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(output, render(page, blocks, ctx).await?).await?;
        Ok(())
    }
}

/// 图片块里存的是音频文件时（靠扩展名判定），导出为 audio 而非 img。
fn is_audio_path(path: Option<&str>) -> bool {
    path.and_then(|p| Path::new(p).extension().and_then(|s| s.to_str()))
        .map(|e| is_audio(&e.to_ascii_lowercase()))
        .unwrap_or(false)
}
