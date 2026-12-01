use super::{ExportContext, Exporter};
use crate::compose::types::{Block, BlockType, Page};
use crate::error::AppResult;
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use maud::{html, DOCTYPE};
use std::path::Path;

pub struct HtmlExporter;

/// 单个媒体内嵌上限：5MB（超过则压缩图片；音频只能跳过）
const MAX_INLINE_BYTES: u64 = 5 * 1024 * 1024;
/// 内嵌图片最大边长，超出后按比例缩小
const MAX_IMAGE_EDGE: u32 = 1600;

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

/// 把超标图片压成 JPEG：先缩到最大 1600px，再逐档降质量，直到小于 5MB。
pub(crate) fn compress_image(bytes: &[u8]) -> Option<(String, Vec<u8>)> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = (img.width(), img.height());
    let scale = (MAX_IMAGE_EDGE as f64 / w.max(h) as f64).min(1.0);
    let resized = if scale < 1.0 {
        img.resize_exact(
            (w as f64 * scale).round().max(1.0) as u32,
            (h as f64 * scale).round().max(1.0) as u32,
            FilterType::Lanczos3,
        )
    } else {
        img
    };
    for quality in [82u8, 70, 58, 46, 34] {
        let mut buf = Vec::new();
        let mut enc = JpegEncoder::new_with_quality(&mut buf, quality);
        if enc.encode_image(&resized).is_err() {
            continue;
        }
        if buf.len() as u64 <= MAX_INLINE_BYTES {
            return Some(("jpeg".to_string(), buf));
        }
    }
    None
}

/// 媒体文件 → data URI。图片超过 5MB 自动压缩后内嵌；音频超过则跳过。
async fn media_data_uri(app_data_dir: &Path, relative: &str) -> AppResult<Option<String>> {
    if relative.is_empty() {
        return Ok(None);
    }
    let path = app_data_dir.join(relative);
    let meta = tokio::fs::metadata(&path).await?;
    let ext = Path::new(relative)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let (final_ext, bytes) = if meta.len() <= MAX_INLINE_BYTES {
        (ext.clone(), tokio::fs::read(&path).await?)
    } else if !is_audio(&ext) {
        let raw = tokio::fs::read(&path).await?;
        match compress_image(&raw) {
            Some((new_ext, compressed)) => (new_ext, compressed),
            None => return Ok(None),
        }
    } else {
        return Ok(None);
    };

    Ok(Some(format!(
        "data:{};base64,{}",
        mime_of(&final_ext),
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
                                    p class="block note" { "（媒体文件过大，未内嵌）" }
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

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// 解析 {size:24;color:#e11d48;font:楷体}，只认白名单键与合法值。
fn parse_style_spec(spec: &str) -> Option<String> {
    let mut css = Vec::new();
    let mut recognized = 0usize;
    for part in spec.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        let (key, value) = match part.split_once(':') {
            Some(p) => (p.0.trim(), p.1.trim()),
            None => continue,
        };
        match key {
            "size" => {
                recognized += 1;
                if let Ok(n) = value.parse::<f64>() {
                    if (8.0..=96.0).contains(&n) {
                        css.push(format!("font-size:{}px", n));
                    }
                }
            }
            "color" => {
                recognized += 1;
                let valid = value.starts_with('#')
                    && value.len() >= 4
                    && value.len() <= 9
                    && value[1..].chars().all(|c| c.is_ascii_hexdigit());
                if valid {
                    css.push(format!("color:{}", value));
                }
            }
            "font" => {
                recognized += 1;
                let safe: String = value.chars().take(60).filter(|c| !"{}<>".contains(*c)).collect();
                if !safe.is_empty() {
                    css.push(format!("font-family:'{}'", safe));
                }
            }
            _ => {}
        }
    }
    if recognized > 0 && !css.is_empty() {
        Some(css.join(";"))
    } else {
        None
    }
}

/// 行内标记：代码占位 → 样式段 → 粗斜体下划线删除线高亮 → 链接。
fn inline_md(s: &str) -> String {
    let mut out = escape_html(s);

    let mut codes: Vec<String> = Vec::new();
    let mut rebuilt = String::with_capacity(out.len());
    let mut rest = out.as_str();
    while let Some(pos) = rest.find('`') {
        rebuilt.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        if let Some(end) = after.find('`') {
            let code = &after[..end];
            if !code.contains('\n') {
                codes.push(format!("<code class=\"md-code\">{}</code>", code));
                rebuilt.push_str(&format!("\u{0}C{}\u{0}", codes.len() - 1));
                rest = &after[end + 1..];
                continue;
            }
        }
        rebuilt.push('`');
        rest = after;
    }
    rebuilt.push_str(rest);
    out = rebuilt;

    // 样式段（非贪婪匹配最近的 {/}）
    let mut rebuilt = String::with_capacity(out.len());
    let mut rest = out.as_str();
    while let Some(open) = rest.find('{') {
        let after_open = &rest[open + 1..];
        let close_spec = match after_open.find('}') {
            Some(p) => p,
            None => {
                rebuilt.push_str(rest);
                rest = "";
                break;
            }
        };
        let spec = &after_open[..close_spec];
        let body_start = close_spec + 1;
        let after_body = &after_open[body_start..];
        let close_mark = match after_body.find("{/}") {
            Some(p) => p,
            None => {
                rebuilt.push_str(&rest[..open + 1]);
                rest = after_open;
                continue;
            }
        };
        let body = &after_body[..close_mark];
        match parse_style_spec(spec) {
            Some(css) => rebuilt.push_str(&format!("<span style=\"{}\">{}</span>", css, body)),
            None => rebuilt.push_str(&rest[..=open + close_spec + 1]),
        }
        rest = &after_body[close_mark + 3..];
    }
    rebuilt.push_str(rest);
    out = rebuilt;

    out = replace_pair(&out, "**", "<strong>", "</strong>");
    out = replace_single_star(&out);
    out = replace_pair(&out, "__", "<u>", "</u>");
    out = replace_pair(&out, "~~", "<s>", "</s>");
    out = replace_pair(&out, "==", "<mark>", "</mark>");

    // 链接：[文字](https://...)
    let mut rebuilt = String::with_capacity(out.len());
    let mut rest = out.as_str();
    while let Some(pos) = rest.find('[') {
        rebuilt.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        let close_bracket = match after.find(']') {
            Some(p) => p,
            None => {
                rebuilt.push('[');
                rest = after;
                continue;
            }
        };
        let label = &after[..close_bracket];
        let after_bracket = &after[close_bracket + 1..];
        if !after_bracket.starts_with("(http") {
            rebuilt.push('[');
            rebuilt.push_str(label);
            rebuilt.push(']');
            rest = after_bracket;
            continue;
        }
        let end = match after_bracket.find(')') {
            Some(p) => p,
            None => {
                rebuilt.push('[');
                rebuilt.push_str(label);
                rebuilt.push(']');
                rest = after_bracket;
                continue;
            }
        };
        let url = &after_bracket[1..end];
        if url.starts_with("http://") || url.starts_with("https://") {
            rebuilt.push_str(&format!(
                "<a href=\"{}\" target=\"_blank\" rel=\"noreferrer\">{}</a>",
                url, label
            ));
        } else {
            rebuilt.push('[');
            rebuilt.push_str(label);
            rebuilt.push(']');
            rebuilt.push_str(after_bracket);
        }
        rest = &after_bracket[end + 1..];
    }
    rebuilt.push_str(rest);
    out = rebuilt;

    let mut final_out = out;
    for (i, code) in codes.iter().enumerate() {
        final_out = final_out.replace(&format!("\u{0}C{}\u{0}", i), code);
    }
    final_out
}

fn replace_pair(s: &str, mark: &str, open: &str, close: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find(mark) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + mark.len()..];
        if let Some(end) = after.find(mark) {
            out.push_str(open);
            out.push_str(&after[..end]);
            out.push_str(close);
            rest = &after[end + mark.len()..];
        } else {
            out.push_str(mark);
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

/// 单星号斜体：只在成对且内容不含换行/空格边界时替换，避免误伤普通星号。
fn replace_single_star(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('*') {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        if let Some(end) = after.find('*') {
            let body = &after[..end];
            if !body.is_empty() && !body.contains('\n') && !body.contains('<') {
                out.push_str("<em>");
                out.push_str(body);
                out.push_str("</em>");
                rest = &after[end + 1..];
                continue;
            }
        }
        out.push('*');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn is_table_sep(line: &str) -> bool {
    let cells = table_cells(line);
    !cells.is_empty()
        && cells
            .iter()
            .all(|c| c.len() >= 3 && c.chars().all(|ch| ch == '-' || ch == ':'))
}

fn table_cells(line: &str) -> Vec<String> {
    let t = line.trim();
    let t = t.strip_prefix('|').unwrap_or(t);
    let t = t.strip_suffix('|').unwrap_or(t);
    t.split('|').map(|c| c.trim().to_string()).collect()
}

/// 把文本块内的轻量 Markdown 标记渲染为 HTML 片段。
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

        if trimmed.starts_with("```") {
            let mut code = String::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code.push_str(lines[i]);
                code.push('\n');
                i += 1;
            }
            if i < lines.len() {
                i += 1;
            }
            out.push_str("<pre><code>");
            out.push_str(&escape_html(&code));
            out.push_str("</code></pre>");
            continue;
        }

        if trimmed.starts_with('|')
            && i + 1 < lines.len()
            && lines[i + 1].trim().starts_with('|')
            && is_table_sep(lines[i + 1])
        {
            let head = table_cells(trimmed);
            i += 2;
            let mut rows: Vec<Vec<String>> = Vec::new();
            while i < lines.len() && lines[i].trim().starts_with('|') {
                rows.push(table_cells(lines[i]));
                i += 1;
            }
            out.push_str("<table class=\"md-table\"><thead><tr>");
            for c in &head {
                out.push_str("<th>");
                out.push_str(&inline_md(c));
                out.push_str("</th>");
            }
            out.push_str("</tr></thead><tbody>");
            for row in rows {
                out.push_str("<tr>");
                for c in &row {
                    out.push_str("<td>");
                    out.push_str(&inline_md(c));
                    out.push_str("</td>");
                }
                out.push_str("</tr>");
            }
            out.push_str("</tbody></table>");
            continue;
        }

        if trimmed.starts_with("### ") {
            out.push_str("<h3>");
            out.push_str(&inline_md(trimmed.trim_start_matches("### ")));
            out.push_str("</h3>");
        } else if trimmed.starts_with("## ") {
            out.push_str("<h2>");
            out.push_str(&inline_md(trimmed.trim_start_matches("## ")));
            out.push_str("</h2>");
        } else if trimmed.starts_with("# ") {
            out.push_str("<h2>");
            out.push_str(&inline_md(trimmed.trim_start_matches("# ")));
            out.push_str("</h2>");
        } else if trimmed.starts_with("> ") {
            out.push_str("<blockquote>");
            out.push_str(&inline_md(trimmed.trim_start_matches("> ")));
            out.push_str("</blockquote>");
        } else if trimmed == "-" || trimmed.starts_with("- ") {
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
                out.push_str(&inline_md(item));
                out.push_str("</li>");
            }
            out.push_str("</ul>");
            continue;
        } else if !trimmed.is_empty() {
            out.push_str("<p>");
            out.push_str(&inline_md(line));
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

fn is_audio_path(path: Option<&str>) -> bool {
    path.and_then(|p| Path::new(p).extension().and_then(|s| s.to_str()))
        .map(|e| is_audio(&e.to_ascii_lowercase()))
        .unwrap_or(false)
}

#[cfg(test)]
mod export_tests {
    use super::*;

    #[test]
    fn inline_markers() {
        let s = "**粗** *斜* __下__ ~~删~~ ==亮== `**码**`";
        let h = inline_md(s);
        assert!(h.contains("<strong>粗</strong>"), "{h}");
        assert!(h.contains("<em>斜</em>"), "{h}");
        assert!(h.contains("<u>下</u>"), "{h}");
        assert!(h.contains("<s>删</s>"), "{h}");
        assert!(h.contains("<mark>亮</mark>"), "{h}");
        assert!(h.contains("<code class=\"md-code\">**码**</code>"), "{h}");
    }

    #[test]
    fn styled_span() {
        let h = inline_md("{size:24;color:#e11d48;font:楷体}红色大字{/}");
        assert!(h.contains("font-size:24px"), "{h}");
        assert!(h.contains("color:#e11d48"), "{h}");
        assert!(h.contains("楷体"), "{h}");
    }

    #[test]
    fn table_block() {
        let h = render_markdown("| A | B |\n| --- | --- |\n| 1 | **2** |");
        assert!(h.contains("<table"), "{h}");
        assert!(h.contains("<th>A</th>"), "{h}");
        assert!(h.contains("<strong>2</strong>"), "{h}");
    }

    /// 超过 5MB 的噪点图必须能被压到 5MB 以内（最坏情况）。
    #[tokio::test]
    async fn compresses_oversized_image() {
        let path = "/tmp/big_noise.png";
        if !std::path::Path::new(path).exists() {
            return; // 测试图由外部脚本生成，缺失时跳过
        }
        let uri = media_data_uri(std::path::Path::new("/tmp"), "big_noise.png")
            .await
            .expect("压缩失败")
            .expect("应返回内嵌 data URI");
        assert!(uri.starts_with("data:image/jpeg;base64,"), "应转 JPEG: {}", &uri[..40]);
        let b64 = uri.split_once(',').unwrap().1;
        let bytes = STANDARD.decode(b64).expect("base64 非法");
        assert!(bytes.len() as u64 <= MAX_INLINE_BYTES, "仍超标: {} bytes", bytes.len());
        println!("压缩后 {} KB", bytes.len() / 1024);
    }
}
