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
/// 图片内嵌上限（超出后压缩到该阈值以内再内嵌）
const MAX_INLINE_BYTES: u64 = 5 * 1024 * 1024;
/// 音视频内嵌上限（20MB 以内直接 base64；超出则外链到 assets-media/）
const MAX_AV_INLINE_BYTES: u64 = 20 * 1024 * 1024;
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
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "m4v" => "video/x-m4v",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        _ => "application/octet-stream",
    }
}

fn is_audio(ext: &str) -> bool {
    matches!(ext, "mp3" | "m4a" | "wav" | "ogg" | "flac" | "aac")
}

fn is_video(ext: &str) -> bool {
    matches!(ext, "mp4" | "webm" | "mov" | "m4v" | "mkv" | "avi")
}

fn is_av(ext: &str) -> bool {
    is_audio(ext) || is_video(ext)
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

/// 媒体文件 → 可用于 src 的字符串。
/// - 图片：≤5MB 直接内嵌，>5MB 自动压缩后内嵌；
/// - 音视频：≤20MB 内嵌 data URI，>20MB 外链到 assets-media/ 子目录（相对路径）；
/// - 剪贴板场景 output_dir=None，超标的音视频跳过（返回 None）。
async fn media_data_uri(
    app_data_dir: &Path,
    relative: &str,
    output_dir: Option<&Path>,
) -> AppResult<Option<String>> {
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

    let limit = if is_av(&ext) {
        MAX_AV_INLINE_BYTES
    } else {
        MAX_INLINE_BYTES
    };

    let (final_ext, bytes) = if meta.len() <= limit {
        (ext.clone(), tokio::fs::read(&path).await?)
    } else if !is_av(&ext) {
        // 超标图片：压缩到 5MB 以内再内嵌
        let raw = tokio::fs::read(&path).await?;
        match compress_image(&raw) {
            Some((new_ext, compressed)) => (new_ext, compressed),
            None => return Ok(None),
        }
    } else {
        // 超标音视频：有输出目录则外链复制，否则跳过
        if let Some(out_dir) = output_dir {
            return media_external(&path, &ext, out_dir).await;
        }
        return Ok(None);
    };

    Ok(Some(format!(
        "data:{};base64,{}",
        mime_of(&final_ext),
        STANDARD.encode(bytes)
    )))
}

/// 把超标音视频复制到输出目录下的 assets-media/ 子目录，返回相对路径 src。
/// 文件名用短 hash 避免中文 / 空格 / 重名问题。
async fn media_external(path: &Path, ext: &str, output_dir: &Path) -> AppResult<Option<String>> {
    let media_dir = output_dir.join("assets-media");
    tokio::fs::create_dir_all(&media_dir).await?;
    let digest = short_hash(&path.to_string_lossy());
    let file_name = format!("media-{}.{}", digest, ext);
    let dest = media_dir.join(&file_name);
    if !dest.exists() {
        tokio::fs::copy(path, &dest).await?;
    }
    Ok(Some(format!("assets-media/{}", file_name)))
}

/// 路径 → 16 位十六进制短哈希（FNV-1a），用于外链媒体文件名去重。
fn short_hash(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", h)
}

/// 自由层图片的绝对定位样式；与前端 FreeLayerImage 的坐标 / 层级 / 透明度规则一致。
fn free_layer_style(block: &Block) -> String {
    let w = if block.pos_w > 0.0 {
        format!("width:{:.0}px;", block.pos_w)
    } else {
        String::new()
    };
    // 衬于文字下方时（z+10 < 0）半透明，与编辑器里看到的一致。
    let opacity = if block.pos_z + 10 < 0 {
        "opacity:.82;"
    } else {
        ""
    };
    format!(
        "position:absolute;left:{:.0}px;top:{:.0}px;{}z-index:{};{}",
        block.pos_x,
        block.pos_y,
        w,
        block.pos_z + 10,
        opacity
    )
}

/// 把 content_text 里的 `@bg asset:相对路径` 行替换成 `@bg data:image/...;base64,...`，
/// 使导出的 HTML 自包含。其它背景值（纯色/渐变/data/http）原样保留。
async fn resolve_bg_assets(text: &str, app_data_dir: &Path) -> AppResult<String> {
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("@bg ") {
            let v = rest.trim();
            if let Some(rel) = v.strip_prefix("asset:") {
                let path = app_data_dir.join(rel);
                if path.exists() {
                    let data = media_data_uri(app_data_dir, rel, None).await?;
                    if let Some(uri) = data {
                        out.push(format!("@bg {}", uri));
                        continue;
                    }
                }
                // 找不到 asset 文件：丢弃该行，避免引用失效
                continue;
            }
        }
        out.push(line.to_string());
    }
    Ok(out.join("\n"))
}

/// 卡片配色：与前端 tone.ts 的六组柔和色板严格一致（bar 色条 + 奇偶背景）。
const CARD_TONES: [(&str, &str, &str); 6] = [
    ("#7c8cf8", "rgba(124, 140, 248, 0.06)", "rgba(124, 140, 248, 0.11)"),
    ("#d39a24", "rgba(211, 154, 36, 0.06)", "rgba(211, 154, 36, 0.12)"),
    ("#3aa9a0", "rgba(58, 169, 160, 0.06)", "rgba(58, 169, 160, 0.11)"),
    ("#e070a5", "rgba(224, 112, 165, 0.06)", "rgba(224, 112, 165, 0.11)"),
    ("#4c9be8", "rgba(76, 155, 232, 0.06)", "rgba(76, 155, 232, 0.11)"),
    ("#8b7ce8", "rgba(139, 124, 232, 0.06)", "rgba(139, 124, 232, 0.11)"),
];

/// 序号从 1 开始，转 0 基索引轮换色板。
fn card_tone(index: usize) -> (&'static str, &'static str) {
    let t = CARD_TONES[(index.saturating_sub(1)) % CARD_TONES.len()];
    let bg = if index % 2 == 0 { t.2 } else { t.1 };
    (t.0, bg)
}

/// 卡片抬头里的类型标签，与 BlockView 的 label 一致。
fn card_label(block: &Block) -> &'static str {
    match block.kind {
        BlockType::Text => "文字",
        BlockType::Image => {
            if is_audio_path(block.image_path.as_deref()) {
                "音频"
            } else if is_video_path(block.image_path.as_deref()) {
                "视频"
            } else {
                "图片"
            }
        }
        BlockType::Divider => "分隔线",
    }
}

/// 编辑器里长文本才显示「折叠」按钮，这里同构判定。
fn is_long_text(block: &Block) -> bool {
    if !matches!(block.kind, BlockType::Text) {
        return false;
    }
    let t = block.content_text.as_deref().unwrap_or("");
    t.lines().count() > 5 || t.chars().count() > 260
}

/// 给已有的 `<h2>/<h3>` 追加稳定锚点 id，供浮动目录跳转。
/// render_markdown 生成的标题标签格式固定，这里做一次线性扫描即可，不改动渲染规则本身，
/// 因此前端同构渲染与既有测试都不受影响。序号跨块递增，保证整页唯一。
fn add_heading_ids(html: &str, seq: &mut usize) -> String {
    let mut out = String::with_capacity(html.len() + 64);
    let mut rest = html;
    loop {
        let p2 = rest.find("<h2>");
        let p3 = rest.find("<h3>");
        let (pos, level) = match (p2, p3) {
            (Some(a), Some(b)) => {
                if a <= b {
                    (a, 2u8)
                } else {
                    (b, 3u8)
                }
            }
            (Some(a), None) => (a, 2),
            (None, Some(b)) => (b, 3),
            (None, None) => break,
        };
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 4..]; // "<h2>"/"<h3>" 都是 4 字节
        let close = if level == 2 { "</h2>" } else { "</h3>" };
        let end = after.find(close).unwrap_or(after.len());
        *seq += 1;
        out.push_str(&format!("<h{} id=\"clip-sec-{}\">", level, seq));
        out.push_str(&after[..end]);
        out.push_str(close);
        rest = &after[end + close.len()..];
    }
    out.push_str(rest);
    out
}

/// 把页面序列化为完整 HTML 文档。
/// output_dir=Some 时，超标音视频会外链复制到该目录的 assets-media/ 子目录。
pub async fn render(
    page: &Page,
    blocks: &[Block],
    ctx: &ExportContext,
    output_dir: Option<&Path>,
) -> AppResult<String> {
    // 预处理块首 @bg asset:相对路径 → data URI（asset_store_background 存的是应用数据目录相对路径）
    let mut prepared: Vec<Block> = Vec::with_capacity(blocks.len());
    for block in blocks {
        let mut b = block.clone();
        if let Some(text) = b.content_text.as_deref() {
            let resolved = resolve_bg_assets(text, &ctx.app_data_dir).await?;
            b.content_text = Some(resolved);
        }
        prepared.push(b);
    }
    let blocks = &prepared;

    let mut images = Vec::with_capacity(blocks.len());
    for block in blocks {
        if block
            .image_path
            .as_deref()
            .map(|p| !p.is_empty())
            .unwrap_or(false)
        {
            images.push(
                media_data_uri(
                    &ctx.app_data_dir,
                    block.image_path.as_deref().unwrap_or(""),
                    output_dir,
                )
                .await?,
            );
        } else {
            images.push(None);
        }
    }

    // 自由层图片单独输出为绝对定位元素；其余块保持流式排版。
    let mut flow_blocks: Vec<&Block> = Vec::new();
    let mut flow_images: Vec<&Option<String>> = Vec::new();
    let mut free_blocks: Vec<&Block> = Vec::new();
    let mut free_images: Vec<&Option<String>> = Vec::new();
    for (block, image) in blocks.iter().zip(images.iter()) {
        if block.free_layer != 0 && !is_audio_path(block.image_path.as_deref()) {
            free_blocks.push(block);
            free_images.push(image);
        } else {
            flow_blocks.push(block);
            flow_images.push(image);
        }
    }

    // 是否含音视频：决定是否注入浮动播放器脚本
    let has_av = flow_blocks
        .iter()
        .any(|b| is_audio_path(b.image_path.as_deref()) || is_video_path(b.image_path.as_deref()));

    // 是否含 Markdown 标题：决定是否注入浮动目录脚本
    let has_heading = blocks.iter().any(|b| {
        b.content_text.as_deref().map_or(false, |text| {
            text.lines().any(|l| {
                let t = l.trim();
                t.starts_with("# ") || t.starts_with("## ") || t.starts_with("### ")
            })
        })
    });

    // 给正文标题生成稳定锚点 id（跨块递增），供浮动目录跳转。
    let mut heading_seq = 0usize;

    // 绝对定位不撑高容器，给页面留够高度，避免自由图片被裁掉
    let page_min_height = free_blocks
        .iter()
        .map(|b| b.pos_y + 420.0)
        .fold(0.0_f64, f64::max);
    let page_style = if page_min_height > 0.0 {
        format!("min-height:{:.0}px;", page_min_height + 80.0)
    } else {
        String::new()
    };

    let title = &page.title;
    let markup = html! {
        (DOCTYPE);
        html lang="zh-CN" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) };
                style { (maud::PreEscaped(include_str!("templates/export.css"))) }
                style { (maud::PreEscaped(include_str!("templates/cards.css"))) }
            }
            body {
                main class="page" style=(page_style) {
                    h1 { (title) };
                    div class="clip-cards" {
                        @for (idx, (block, image)) in flow_blocks.iter().zip(flow_images.iter()).enumerate() {
                            @let card_no = idx + 1;
                            @let (bar, bg) = card_tone(card_no);
                            div class="clip-card" style=(format!("border-left-color:{};background-color:{}", bar, bg)) {
                                div class="clip-card-head" {
                                    span class="clip-card-num" style=(format!("background-color:{}", bar)) { (card_no) };
                                    span class="clip-card-del" { "删除" };
                                    span class="clip-card-label" { (format!("⋮⋮ {}", card_label(block))) };
                                    span class="clip-card-check" {
                                        span class="box" {}; "选"
                                    };
                                    span class="clip-card-tools" {
                                        @if matches!(block.kind, BlockType::Text) { span class="act" { "源码" }; }
                                        @if is_long_text(block) { span class="act" { "折叠" }; }
                                    };
                                }
                                div class="clip-card-body" {
                                    @match block.kind {
                                        BlockType::Text => {
                                            (maud::PreEscaped(add_heading_ids(&render_markdown(block.content_text.as_deref().unwrap_or("")), &mut heading_seq)))
                                            @if let Some(src) = image {
                                                @if is_audio_path(block.image_path.as_deref()) {
                                                    audio class="block audio" controls src=(src) {}
                                                } @else if is_video_path(block.image_path.as_deref()) {
                                                    div class="block video-wrap" {
                                                        video class="block video" controls preload="metadata" src=(src) {}
                                                    }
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
                                                } @else if is_video_path(block.image_path.as_deref()) {
                                                    div class="block video-wrap" {
                                                        video class="block video" controls preload="metadata" src=(src) {}
                                                    }
                                                } @else {
                                                    figure class="block image" {
                                                        img src=(src) alt="图片";
                                                    }
                                                }
                                            } @else if block.image_path.is_some() {
                                                p class="block note" { "（媒体文件过大，未能导出）" }
                                            }
                                        },
                                        BlockType::Divider => hr class="divider-card";
                                    }
                                }
                            }
                        }
                    }
                    @for (block, image) in free_blocks.iter().zip(free_images.iter()) {
                        @if let Some(src) = image {
                            div class="free-image" style=(free_layer_style(block))
                                data-x=(block.pos_x) data-y=(block.pos_y)
                                data-w=(block.pos_w) data-z=(block.pos_z) {
                                img src=(src) alt="自由层图片";
                                // 图文合并块进自由层时保留文字
                                @if let Some(text) = block.content_text.as_deref() {
                                    @if !text.trim().is_empty() {
                                        div class="free-text" {
                                            (maud::PreEscaped(add_heading_ids(&render_markdown(text), &mut heading_seq)))
                                        }
                                    }
                                }
                            }
                        } @else if block.image_path.is_some() {
                            p class="block note" { "（自由层图片过大，未内嵌）" }
                        }
                    }
                }
                @if has_av {
                    script { (maud::PreEscaped(include_str!("templates/float_player.js"))) }
                }
                @if has_heading {
                    script { (maud::PreEscaped(include_str!("templates/toc.js"))) }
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
            "font" => {
                recognized += 1;
                let safe: String = value
                    .chars()
                    .take(60)
                    .filter(|c| !"{}<>;".contains(*c))
                    .collect();
                if !safe.is_empty() {
                    css.push(format!("font-family:'{}'", safe));
                }
            }
            "bg" | "color" => {
                recognized += 1;
                let valid = value.starts_with('#')
                    && value.len() >= 4
                    && value.len() <= 9
                    && value[1..].chars().all(|c| c.is_ascii_hexdigit());
                if valid {
                    if key == "bg" {
                        css.push(format!("background-color:{}", value));
                        css.push("border-radius:4px;padding:0 3px".to_string());
                    } else {
                        css.push(format!("color:{}", value));
                    }
                }
            }
            "b" | "i" | "s" | "u" => {
                recognized += 1;
                match key {
                    "b" => css.push("font-weight:700".to_string()),
                    "i" => css.push("font-style:italic".to_string()),
                    "s" => css.push("text-decoration:line-through".to_string()),
                    _ => css.push("text-decoration:underline".to_string()),
                }
            }
            "ls" | "lh" | "radius" | "pad" => {
                recognized += 1;
                if let Ok(n) = value.parse::<f64>() {
                    match key {
                        "ls" if (-2.0..=20.0).contains(&n) => {
                            css.push(format!("letter-spacing:{}px", n))
                        }
                        "lh" if (1.0..=3.0).contains(&n) => css.push(format!("line-height:{}", n)),
                        "radius" if (0.0..=40.0).contains(&n) => {
                            css.push(format!("border-radius:{}px", n))
                        }
                        "pad" if (0.0..=40.0).contains(&n) => css.push(format!("padding:{}px", n)),
                        _ => {}
                    }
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

/// TSV 表格：至少两行、且至少两行含制表符才认，避免误判普通缩进文本。
fn is_tsv_table(text: &str) -> bool {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines.len() >= 2 && lines.iter().filter(|l| l.contains('\t')).count() >= 2
}

/// TSV → 真表格；前端 TsvTableEditor 编辑的就是这个格式。
fn render_tsv_table(text: &str) -> String {
    let rows: Vec<Vec<String>> = text
        .lines()
        .map(|line| line.split('\t').map(|c| c.to_string()).collect())
        .collect();
    if rows.is_empty() {
        return String::new();
    }
    let mut out = String::from("<table class=\"md-table tsv-table\"><thead><tr>");
    for c in &rows[0] {
        out.push_str("<th>");
        out.push_str(&inline_md(c));
        out.push_str("</th>");
    }
    out.push_str("</tr></thead><tbody>");
    for row in rows.iter().skip(1) {
        out.push_str("<tr>");
        for c in row {
            out.push_str("<td>");
            out.push_str(&inline_md(c));
            out.push_str("</td>");
        }
        out.push_str("</tr>");
    }
    out.push_str("</tbody></table>");
    out
}

/// 把文本块内的轻量 Markdown 标记渲染为 HTML 片段。
pub(crate) fn render_markdown(text: &str) -> String {
    if text.trim().is_empty() {
        return String::new();
    }
    // TSV 表格整块优先，不再逐行解析 Markdown
    if is_tsv_table(text) {
        return render_tsv_table(text);
    }
    let mut out = String::new();
    let lines: Vec<&str> = text.lines().collect();
    let mut i = 0;

    // 块首指令：@bg <url> / @align left|center|right —— 包一层容器承载背景与对齐
    let mut block_style: Vec<String> = Vec::new();
    while i < lines.len() {
        let t = lines[i].trim();
        if let Some(url) = t.strip_prefix("@bg ") {
            let url = url.trim();
            if is_hex_color(url) {
                block_style.push(format!("background-color:{}", url));
            } else if is_css_gradient(url) {
                block_style.push(format!("background-image:{}", url));
            } else if url.starts_with("data:image/")
                || url.starts_with("http://")
                || url.starts_with("https://")
            {
                // 外层 style="..." 用双引号，CSS url 必须用单引号，否则属性会被提前截断。
                let safe = url.replace('"', "").replace('\'', "");
                block_style.push(format!(
                    "background-image:url('{}');background-size:cover;background-position:center;background-repeat:no-repeat",
                    safe
                ));
            }
            i += 1;
            continue;
        }
        if let Some(align) = t.strip_prefix("@align ") {
            let align = align.trim();
            if matches!(align, "left" | "center" | "right" | "justify") {
                block_style.push(format!("text-align:{}", align));
            }
            i += 1;
            continue;
        }
        break;
    }
    let has_block = !block_style.is_empty();
    if has_block {
        out.push_str("<div class=\"md-block\" style=\"");
        out.push_str(&block_style.join(";"));
        out.push_str("\">");
    }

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
    if has_block {
        out.push_str("</div>");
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
        let html = render(page, blocks, ctx, output.parent()).await?;
        tokio::fs::write(output, html).await?;
        Ok(())
    }
}

fn is_audio_path(path: Option<&str>) -> bool {
    path.and_then(|p| Path::new(p).extension().and_then(|s| s.to_str()))
        .map(|e| is_audio(&e.to_ascii_lowercase()))
        .unwrap_or(false)
}

fn is_video_path(path: Option<&str>) -> bool {
    path.and_then(|p| Path::new(p).extension().and_then(|s| s.to_str()))
        .map(|e| is_video(&e.to_ascii_lowercase()))
        .unwrap_or(false)
}

fn is_hex_color(s: &str) -> bool {
    s.len() >= 4
        && s.len() <= 9
        && s.starts_with('#')
        && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn is_css_gradient(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    (lower.starts_with("linear-gradient(")
        || lower.starts_with("radial-gradient(")
        || lower.starts_with("conic-gradient("))
        && s.ends_with(')')
}

#[cfg(test)]
mod export_tests {
    use super::*;
    use crate::compose::types::BlockType;

    #[test]
    fn free_layer_style_keeps_coords_and_z() {
        let block = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Image,
            content_text: None,
            image_path: Some("assets/blocks/x.png".into()),
            sort_key: 1000.0,
            free_layer: 1,
            pos_x: 120.0,
            pos_y: 80.0,
            pos_w: 360.0,
            pos_z: -3,
            created_at: 0,
            updated_at: 0,
        };
        let style = free_layer_style(&block);
        assert!(style.contains("left:120px"), "{style}");
        assert!(style.contains("top:80px"), "{style}");
        assert!(style.contains("width:360px"), "{style}");
        // 流层 z-index=0，自由层统一 +10：-3 → 7，仍在文字下面
        assert!(style.contains("z-index:7"), "{style}");
    }

    #[test]
    fn video_detection_and_mime() {
        assert!(is_video("mp4"));
        assert!(is_video("webm"));
        assert!(!is_video("mp3"));
        assert!(is_av("mp3") && is_av("mp4"));
        assert_eq!(mime_of("mp4"), "video/mp4");
        assert_eq!(mime_of("webm"), "video/webm");
        assert!(is_video_path(Some("assets/media/a.MP4")));
        assert!(!is_video_path(Some("assets/media/a.mp3")));
    }

    /// 超标音视频外链：复制到 assets-media/ 并返回相对路径 src。
    #[tokio::test]
    async fn externalizes_media_to_sidecar_dir() {
        let base = std::env::temp_dir().join(format!("clip199_media_test_{}", std::process::id()));
        let src_dir = base.join("src");
        let out_dir = base.join("out");
        let _ = tokio::fs::remove_dir_all(&base).await;
        tokio::fs::create_dir_all(&src_dir).await.unwrap();

        let src = src_dir.join("视频.mp4");
        tokio::fs::write(&src, b"fake mp4 bytes").await.unwrap();

        let href = media_external(&src, "mp4", &out_dir)
            .await
            .unwrap()
            .unwrap();
        assert!(href.starts_with("assets-media/media-"), "{href}");
        assert!(href.ends_with(".mp4"), "{href}");
        let dest = out_dir.join(&href);
        assert!(dest.exists(), "外链文件应被复制到输出目录");
        assert_eq!(tokio::fs::read(&dest).await.unwrap(), b"fake mp4 bytes");

        // 同路径重复调用不报错（幂等）
        let href2 = media_external(&src, "mp4", &out_dir)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(href, href2);

        let _ = tokio::fs::remove_dir_all(&base).await;
    }

    #[test]
    fn short_hash_is_stable_and_hex() {
        let a = short_hash("assets/media/视频.mp4");
        let b = short_hash("assets/media/视频.mp4");
        let c = short_hash("assets/media/别的.mp4");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 16);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[tokio::test]
    async fn card_style_export_matches_editor() {
        let ctx = ExportContext {
            app_data_dir: std::path::PathBuf::from("/nonexistent"),
        };
        let page = Page {
            id: 1,
            title: "卡片导出".into(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        };
        let base = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Text,
            content_text: None,
            image_path: None,
            sort_key: 0.0,
            free_layer: 0,
            pos_x: 0.0,
            pos_y: 0.0,
            pos_w: 0.0,
            pos_z: 0,
            created_at: 0,
            updated_at: 0,
        };
        let mut b1 = base.clone();
        b1.id = 1;
        b1.content_text = Some("# 标题\n正文".into());
        let mut b2 = base.clone();
        b2.id = 2;
        b2.content_text = Some("第二块".into());
        let mut b3 = base.clone();
        b3.id = 3;
        b3.kind = BlockType::Divider;

        let html = render(&page, &[b1, b2, b3], &ctx, None).await.unwrap();
        // 卡片外壳 + 卡片样式表
        assert!(html.contains("clip-cards"), "{html}");
        assert!(html.contains("clip-card-head") && html.contains("clip-card-body"), "{html}");
        // 序号 1/2/3 徽章
        assert!(html.contains(">1</span>") && html.contains(">2</span>") && html.contains(">3</span>"), "{html}");
        // 相邻卡片色板不同：第一块蓝色条，第二块橙黄条
        assert!(html.contains("border-left-color:#7c8cf8"), "{html}");
        assert!(html.contains("border-left-color:#d39a24"), "{html}");
        // 抬头文字
        assert!(html.contains("删除") && html.contains("⋮⋮ 文字") && html.contains("源码"), "{html}");
        // 正文仍渲染 Markdown 且带锚点
        assert!(html.contains("<h2 id=\"clip-sec-1\">"), "{html}");
        // 卡片样式表被注入
        assert!(html.contains(".clip-card{") || html.contains(".clip-card {"), "{html}");
    }

    #[test]
    fn heading_anchors_are_stable_and_unique() {
        // 标题按出现顺序拿到唯一 id，正文普通段落不受影响
        let h = render_markdown("# 概览\n正文\n## 细节\n### 小结\n# 结尾");
        let anchored = add_heading_ids(&h, &mut 0);
        assert!(anchored.contains("id=\"clip-sec-1\""), "{anchored}");
        assert!(anchored.contains("id=\"clip-sec-2\""), "{anchored}");
        assert!(anchored.contains("id=\"clip-sec-3\""), "{anchored}");
        assert!(anchored.contains("id=\"clip-sec-4\""), "{anchored}");
        // # 与 ## 都渲染成 h2，### 渲染成 h3，锚点都要覆盖
        assert!(anchored.contains("<h2 id=\"clip-sec-1\">"), "{anchored}");
        assert!(anchored.contains("<h3 id=\"clip-sec-3\">"), "{anchored}");
        // 序号跨调用连续递增，保证整页唯一
        let mut seq = 10;
        let a = add_heading_ids(&render_markdown("# A"), &mut seq);
        let b = add_heading_ids(&render_markdown("## B"), &mut seq);
        assert!(a.contains("id=\"clip-sec-11\""), "{a}");
        assert!(b.contains("id=\"clip-sec-12\""), "{b}");
        // 无标题的正文不加 id
        let none = add_heading_ids(&render_markdown("**粗体**段落"), &mut 0);
        assert!(!none.contains("clip-sec-"), "{none}");
    }

    #[tokio::test]
    async fn toc_script_injected_only_when_headings_present() {
        let ctx = ExportContext {
            app_data_dir: std::path::PathBuf::from("/nonexistent"),
        };
        let page = Page {
            id: 1,
            title: "带目录的页面".into(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        };
        let base = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Text,
            content_text: None,
            image_path: None,
            sort_key: 0.0,
            free_layer: 0,
            pos_x: 0.0,
            pos_y: 0.0,
            pos_w: 0.0,
            pos_z: 0,
            created_at: 0,
            updated_at: 0,
        };
        // 含标题：注入目录脚本 + 锚点
        let mut with_h = base.clone();
        with_h.content_text = Some("# 第一章\n内容\n## 1.1 小节".into());
        let html = render(&page, &[with_h], &ctx, None).await.unwrap();
        assert!(html.contains("clip-toc-style"), "应注入目录样式");
        assert!(html.contains("clip-sec-1"), "标题应带锚点 id");
        assert!(html.contains("页面目录"), "应注入目录面板");

        // 无标题：不注入目录脚本
        let mut no_h = base.clone();
        no_h.content_text = Some("纯文本，没有标题".into());
        let html2 = render(&page, &[no_h], &ctx, None).await.unwrap();
        assert!(!html2.contains("clip-toc-style"), "无标题不应注入目录");
        assert!(!html2.contains("id=\"clip-sec-"), "无标题不应有锚点");
    }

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
    fn extended_style_spec() {
        let h = inline_md("{bg:#fef08a;b:1;i:1;s:1}高亮加粗{/}");
        assert!(h.contains("background-color:#fef08a"), "{h}");
        assert!(h.contains("font-weight:700"), "{h}");
        assert!(h.contains("font-style:italic"), "{h}");
        assert!(h.contains("line-through"), "{h}");
        let h2 = inline_md("{ls:2;lh:1.8}字距行高{/}");
        assert!(h2.contains("letter-spacing:2px"), "{h2}");
        assert!(h2.contains("line-height:1.8"), "{h2}");
    }

    #[test]
    fn block_directives_export() {
        let h = render_markdown("@align center\n@bg data:image/png;base64,AAAA\n**居中标题**");
        assert!(h.contains("md-block"), "{h}");
        assert!(h.contains("text-align:center"), "{h}");
        assert!(h.contains("background-image:url"), "{h}");
        // 回归：CSS url 内不能出现双引号，否则 style="..." 属性被截断，背景图永远不显示
        assert!(!h.contains("url(\""), "{h}");
        assert!(h.contains("url('data:image/png;base64,AAAA')"), "{h}");
        assert!(h.contains("data:image/png;base64,AAAA"), "{h}");
        // 指令行本身不应作为正文渲染出来
        assert!(!h.contains("<p>@align"), "{h}");
        assert!(!h.contains("<p>@bg"), "{h}");
        assert!(h.contains("<strong>居中标题</strong>"), "{h}");
    }

    #[test]
    fn block_background_solid_and_gradient_export() {
        let solid = render_markdown("@bg #dbeafe\n**标题**");
        assert!(solid.contains("background-color:#dbeafe"), "{solid}");
        assert!(!solid.contains("<p>@bg"), "{solid}");
        let grad = render_markdown("@bg linear-gradient(135deg,#fef3c7,#fde68a)\n渐变文字");
        assert!(
            grad.contains("background-image:linear-gradient(135deg,#fef3c7,#fde68a)"),
            "{grad}"
        );
        assert!(!grad.contains("<p>@bg"), "{grad}");
        assert!(is_hex_color("#fff") && is_hex_color("#aabbccdd"));
        assert!(!is_hex_color("red"));
        assert!(is_css_gradient("linear-gradient(135deg,#fff,#000)"));
        assert!(is_css_gradient("radial-gradient(circle,#fff,#000)"));
        assert!(!is_css_gradient("linear-gradient(135deg,#fff,#000"));
    }

    #[test]
    fn float_player_injected_for_av_blocks() {
        use crate::compose::types::BlockType;
        let base = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Image,
            content_text: None,
            image_path: Some("assets/media/a.mp3".into()),
            sort_key: 1000.0,
            free_layer: 0,
            pos_x: 0.0,
            pos_y: 0.0,
            pos_w: 0.0,
            pos_z: 0,
            created_at: 0,
            updated_at: 0,
        };
        let ctx = ExportContext {
            app_data_dir: std::path::PathBuf::from("/nonexistent"),
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        // 音频文件不存在 → media_data_uri 返回 Err？实际 metadata 失败会返回 Err；此处仅验证脚本注入逻辑，用空 path 跳过
        let mut no_av = base.clone();
        no_av.image_path = None;
        let html_no = rt
            .block_on(render(
                &Page {
                    id: 1,
                    title: "t".into(),
                    sort_order: 0,
                    created_at: 0,
                    updated_at: 0,
                },
                &[no_av],
                &ctx,
                None,
            ))
            .unwrap();
        assert!(!html_no.contains("clip-dock"), "无音视频不应注入浮窗脚本");

        // 直接验证 has_av 判定分支：用真实存在的假音频文件
        let dir = std::env::temp_dir().join(format!("clip199_av_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let mp3 = dir.join("a.mp3");
        std::fs::write(&mp3, b"fake").unwrap();
        let ctx2 = ExportContext {
            app_data_dir: dir.clone(),
        };
        let mut with_av = base.clone();
        with_av.image_path = Some("a.mp3".into());
        let html = rt
            .block_on(render(
                &Page {
                    id: 1,
                    title: "t".into(),
                    sort_order: 0,
                    created_at: 0,
                    updated_at: 0,
                },
                &[with_av],
                &ctx2,
                None,
            ))
            .unwrap();
        assert!(html.contains("clip-dock"), "有音频应注入浮窗脚本");
        assert!(html.contains("audio"), "{html}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn table_block() {
        let h = render_markdown("| A | B |\n| --- | --- |\n| 1 | **2** |");
        assert!(h.contains("<table"), "{h}");
        assert!(h.contains("<th>A</th>"), "{h}");
        assert!(h.contains("<strong>2</strong>"), "{h}");
    }

    #[test]
    fn tsv_table_block() {
        let h = render_markdown("\t列A\t列B\n行1\t内容1\t**粗2**");
        assert!(h.contains("tsv-table"), "{h}");
        assert!(
            h.contains("<th>列A</th>") && h.contains("<th>列B</th>"),
            "{h}"
        );
        assert!(h.contains("<td>内容1</td>"), "{h}");
        assert!(h.contains("<strong>粗2</strong>"), "{h}");
    }

    /// 超过 5MB 的噪点图必须能被压到 5MB 以内（最坏情况）。
    #[tokio::test]
    async fn compresses_oversized_image() {
        let path = "/tmp/big_noise.png";
        if !std::path::Path::new(path).exists() {
            return; // 测试图由外部脚本生成，缺失时跳过
        }
        let uri = media_data_uri(std::path::Path::new("/tmp"), "big_noise.png", None)
            .await
            .expect("压缩失败")
            .expect("应返回内嵌 data URI");
        assert!(
            uri.starts_with("data:image/jpeg;base64,"),
            "应转 JPEG: {}",
            &uri[..40]
        );
        let b64 = uri.split_once(',').unwrap().1;
        let bytes = STANDARD.decode(b64).expect("base64 非法");
        assert!(
            bytes.len() as u64 <= MAX_INLINE_BYTES,
            "仍超标: {} bytes",
            bytes.len()
        );
        println!("压缩后 {} KB", bytes.len() / 1024);
    }
}
