//! 幻灯片工具导出器：把一页的每个块变成一张 reveal.js 幻灯片，
//! 并写出一个「本地文件夹形式的幻灯片设计工具」——离线、可外挂库、可再编辑。
//!
//! 目录结构：
//!   <out>/
//!     index.html          工具入口（编辑 / 播放双模式）
//!     editor.js / editor.css
//!     slides-data.js      window.__SLIDES__ = {...}
//!     lib/reveal/...      reveal.js 核心 + 主题 + 插件
//!     assets/             图片素材（相对路径引用）

use super::html::{compress_image, render_markdown};
use super::ExportContext;
use crate::compose::types::{Block, BlockType, Page};
use crate::error::{AppError, AppResult};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::path::Path;

const MAX_INLINE_BYTES: u64 = 5 * 1024 * 1024;

/// 工具入口与编辑层：编译进二进制，导出时原样写出。
const INDEX_HTML: &str = include_str!("templates/tool/index.html");
const EDITOR_JS: &str = include_str!("templates/tool/editor.js");
const EDITOR_CSS: &str = include_str!("templates/tool/editor.css");

/// 6 款动画库：(相对路径, 字节)。UMD/IIFE，file:// 可直接加载。
const ANIM_FILES: &[(&str, &[u8])] = &[
    (
        "animate.min.css",
        include_bytes!("templates/tool/anim/animate.min.css"),
    ),
    (
        "gsap.min.js",
        include_bytes!("templates/tool/anim/gsap.min.js"),
    ),
    (
        "anime.min.js",
        include_bytes!("templates/tool/anim/anime.min.js"),
    ),
    (
        "confetti.browser.min.js",
        include_bytes!("templates/tool/anim/confetti.browser.min.js"),
    ),
    (
        "typed.umd.js",
        include_bytes!("templates/tool/anim/typed.umd.js"),
    ),
    (
        "particles.min.js",
        include_bytes!("templates/tool/anim/particles.min.js"),
    ),
];

/// Python 保存助手与跨平台启动脚本。
const SAVE_SERVER_PY: &str = include_str!("templates/tool/save_server.py");
const START_BAT: &str = include_str!("templates/tool/启动保存服务.bat");
const START_SH: &str = include_str!("templates/tool/启动保存服务.sh");
const PLUGINS_MANIFEST: &str = include_str!("templates/tool/plugins/manifest.js");
const PLUGINS_README: &str = include_str!("templates/tool/plugins/README.txt");

/// reveal.js 资源：(相对路径, 字节)。编译进二进制，开发/生产一致。
const REVEAL_FILES: &[(&str, &[u8])] = &[
    (
        "reveal.js",
        include_bytes!("templates/tool/reveal/reveal.js"),
    ),
    (
        "reveal.css",
        include_bytes!("templates/tool/reveal/reveal.css"),
    ),
    (
        "plugin/notes.js",
        include_bytes!("templates/tool/reveal/plugin/notes.js"),
    ),
    (
        "plugin/search.js",
        include_bytes!("templates/tool/reveal/plugin/search.js"),
    ),
    (
        "plugin/zoom.js",
        include_bytes!("templates/tool/reveal/plugin/zoom.js"),
    ),
    (
        "theme/black.css",
        include_bytes!("templates/tool/reveal/theme/black.css"),
    ),
    (
        "theme/white.css",
        include_bytes!("templates/tool/reveal/theme/white.css"),
    ),
    (
        "theme/solarized.css",
        include_bytes!("templates/tool/reveal/theme/solarized.css"),
    ),
    (
        "theme/moon.css",
        include_bytes!("templates/tool/reveal/theme/moon.css"),
    ),
    (
        "theme/serif.css",
        include_bytes!("templates/tool/reveal/theme/serif.css"),
    ),
    (
        "theme/simple.css",
        include_bytes!("templates/tool/reveal/theme/simple.css"),
    ),
    (
        "theme/sky.css",
        include_bytes!("templates/tool/reveal/theme/sky.css"),
    ),
    (
        "theme/beige.css",
        include_bytes!("templates/tool/reveal/theme/beige.css"),
    ),
    (
        "theme/night.css",
        include_bytes!("templates/tool/reveal/theme/night.css"),
    ),
    (
        "theme/league.css",
        include_bytes!("templates/tool/reveal/theme/league.css"),
    ),
    (
        "theme/dracula.css",
        include_bytes!("templates/tool/reveal/theme/dracula.css"),
    ),
];

/// 一个块 → 一张幻灯片的数据结构（序列化到 slides-data.js）。
#[derive(Debug, Clone, Serialize)]
struct Slide {
    /// 源块 id
    id: i64,
    /// 标题（页面标题 + 块序号 / 块自带首行）
    title: String,
    /// 正文 HTML（render_markdown 结果）
    html: String,
    /// 图片相对路径（assets/xxx），可空
    image: Option<String>,
    /// 图片是否衬底（z+10<0）
    image_behind: bool,
    /// 块类型，便于工具端区分
    kind: String,
    /// 自由层坐标（有则展示为绝对定位）
    free: Option<FreeGeom>,
    /// 该页转场特效（工具端可改）
    transition: String,
    /// 演讲者备注（工具端可改）
    notes: String,
    /// 该页入场动画（animate.css 名称，工具端可改）
    enter_anim: String,
    /// 该页文字动画粒度：para / line / char，空表示沿用全局
    #[serde(default)]
    text_scope: String,
    /// 分组 id：同一源块切出的子页共享，用于垂直堆叠（= 源块 id）
    group_id: i64,
    /// 组内子页序号（0 起）；未切割的块为 0
    sub_index: usize,
    /// 组内子页总数（1 表示未切割）
    sub_count: usize,
}

#[derive(Debug, Clone, Serialize)]
struct FreeGeom {
    x: f64,
    y: f64,
    w: f64,
    z: i64,
}

/// 全局动画特效配置（工具端可视化设置）。
#[derive(Debug, Clone, Serialize)]
struct FxConfig {
    /// 全局默认入场动画（animate.css 名称）
    enter: String,
    /// 文字动画样式：fade / rise / zoom / pop / blur / 空
    highlight: String,
    /// 文字动画粒度：para / line / char
    #[serde(default)]
    text_scope: String,
    /// 打字机速度：fast / normal / slow / 空
    typed: String,
    /// 粒子背景开关
    particles: bool,
    /// 粒子密度
    #[serde(rename = "particlesDensity")]
    particles_density: u32,
    /// 末页撒花开关
    confetti: bool,
}

impl Default for FxConfig {
    fn default() -> Self {
        FxConfig {
            enter: String::new(),
            highlight: String::new(),
            text_scope: "para".to_string(),
            typed: String::new(),
            particles: false,
            particles_density: 70,
            confetti: false,
        }
    }
}

/// 自动分页配置：决定长卡片如何切成子页。导出时写入默认值，
/// 工具端读取后可在设置面板调整，并对已有内容重新分页（无需重新导出）。
#[derive(Debug, Clone, Serialize)]
struct PaginationConfig {
    /// 切割策略：chars=按字符预算 / blocks=按段落数 / heading=按标题分节
    mode: String,
    /// chars 策略下每页字符预算
    budget: usize,
    /// blocks 策略下每页段落数
    #[serde(rename = "blocksPerPage")]
    blocks_per_page: usize,
}

impl Default for PaginationConfig {
    fn default() -> Self {
        PaginationConfig {
            mode: "chars".to_string(),
            budget: CHARS_PER_PAGE,
            blocks_per_page: 4,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct SlidesData {
    title: String,
    theme: String,
    auto_slide: u32,
    loop_slides: bool,
    fx: FxConfig,
    #[serde(rename = "pagination")]
    page_cfg: PaginationConfig,
    slides: Vec<Slide>,
}

fn is_audio(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    [".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac"]
        .iter()
        .any(|e| lower.ends_with(e))
}

fn ext_of(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase()
}

fn mime_of(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// 把图片素材写进 assets/，返回相对路径；超大图压成 JPEG。
/// 返回 None 表示没有可用图片。
async fn copy_asset(
    app_data_dir: &Path,
    relative: &str,
    assets_dir: &Path,
    file_stem: &str,
) -> AppResult<Option<String>> {
    if relative.is_empty() {
        return Ok(None);
    }
    let src = app_data_dir.join(relative);
    let meta = tokio::fs::metadata(&src).await?;
    let ext = ext_of(relative);

    let (final_ext, bytes) = if meta.len() <= MAX_INLINE_BYTES {
        (ext, tokio::fs::read(&src).await?)
    } else if !is_audio(relative) {
        let raw = tokio::fs::read(&src).await?;
        match compress_image(&raw) {
            Some((_, b)) => ("jpg".to_string(), b),
            None => return Ok(None),
        }
    } else {
        // 音频不进幻灯片素材（reveal 不需要）
        return Ok(None);
    };

    let name = format!("{}.{}", file_stem, final_ext);
    let dest = assets_dir.join(&name);
    tokio::fs::write(&dest, &bytes).await?;
    // 统一用 data URI 引用，避免 file:// 在部分浏览器被拦；
    // 图片已单独落盘，data URI 让工具 HTML 挪到任意位置都能显示。
    let uri = format!(
        "data:{};base64,{}",
        mime_of(&final_ext),
        STANDARD.encode(bytes)
    );
    Ok(Some(uri))
}

/// 从块的 markdown 首行提取一个简短标题。
fn derive_title(block: &Block, index: usize) -> String {
    if let Some(text) = block.content_text.as_deref() {
        for line in text.lines() {
            let l = line.trim();
            if l.is_empty() {
                continue;
            }
            let clean = l
                .trim_start_matches('#')
                .trim()
                .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == ' ')
                .trim();
            if !clean.is_empty() {
                let mut t: String = clean.chars().take(24).collect();
                if clean.chars().count() > 24 {
                    t.push('…');
                }
                return t;
            }
        }
    }
    format!("第 {} 页", index + 1)
}

/// 单页正文的「视觉预算」：估算字符数。超过则切成多个子页（垂直堆叠）。
/// 16:9 舞台在不缩字的情况下，一页容纳约 500~700 个中文字符较舒适，取 600。
const CHARS_PER_PAGE: usize = 600;

/// 把 render_markdown 产出的 HTML 切成完整的顶层块级元素序列。
/// 顶层元素包括 <p>/<h2>/<h3>/<ul>/<blockquote>/<pre>/<table> 等；
/// 用标签深度计数确保嵌套标签（如 <ul><li>）不被切断，表格/代码块整块保留。
fn split_html_blocks(html: &str) -> Vec<String> {
    let bytes = html.as_bytes();
    // 纯字节比较，避免按字节位置切片落到 UTF-8 多字节字符中间
    fn starts_at(bytes: &[u8], pos: usize, pat: &[u8]) -> bool {
        pos + pat.len() <= bytes.len() && &bytes[pos..pos + pat.len()] == pat
    }
    let mut blocks = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] != b'<' || i + 1 >= bytes.len() || !bytes[i + 1].is_ascii_alphabetic() {
            i += 1;
            continue;
        }
        let start = i;
        // 解析开标签名（ASCII）
        let mut j = i + 1;
        while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'-') {
            j += 1;
        }
        let tag = &bytes[i + 1..j]; // 纯 ASCII 字节
                                    // 自闭合/空元素：img/br/hr/input 等，作为独立小块
        if matches!(tag, b"img" | b"br" | b"hr" | b"input" | b"meta" | b"link") {
            while j < bytes.len() && bytes[j] != b'>' {
                j += 1;
            }
            if j < bytes.len() {
                j += 1;
            }
            blocks.push(html[start..j].to_string());
            i = j;
            continue;
        }
        // 构造 open/close 的字节模式
        let mut open_pat = Vec::with_capacity(tag.len() + 1);
        open_pat.push(b'<');
        open_pat.extend_from_slice(tag);
        let mut close_pat = Vec::with_capacity(tag.len() + 3);
        close_pat.extend_from_slice(b"</");
        close_pat.extend_from_slice(tag);
        close_pat.push(b'>');

        let mut depth = 0i32;
        let mut k = i;
        let mut end = bytes.len();
        while k < bytes.len() {
            if bytes[k] == b'<' {
                if starts_at(bytes, k, &close_pat) {
                    depth -= 1;
                    if depth == 0 {
                        end = k + close_pat.len();
                        break;
                    }
                    k += close_pat.len();
                    continue;
                } else if starts_at(bytes, k, &open_pat) {
                    let after = k + open_pat.len();
                    if after >= bytes.len() || bytes[after] == b'>' || bytes[after] == b' ' {
                        depth += 1;
                    }
                }
            }
            k += 1;
        }
        // end 一定落在 '<' 之后或末尾，都是 UTF-8 边界
        blocks.push(html[start..end.min(bytes.len())].to_string());
        i = end;
    }
    if blocks.is_empty() && !html.is_empty() {
        blocks.push(html.to_string());
    }
    blocks
}

/// 估算一段 HTML 的可见字符数（粗略去掉标签后的字符数）。
fn visible_len(html: &str) -> usize {
    let mut n = 0usize;
    let mut in_tag = false;
    for c in html.chars() {
        if c == '<' {
            in_tag = true;
        } else if c == '>' {
            in_tag = false;
        } else if !in_tag {
            n += 1;
        }
    }
    n
}

/// 判断一个块是否是标题（heading 策略据此开新页）。
fn is_heading_block(block: &str) -> bool {
    let b = block.as_bytes();
    b.starts_with(b"<h2") || b.starts_with(b"<h3") || b.starts_with(b"<h1")
}

/// 把 HTML 按配置打包成若干子页。每个顶层块整块放入一页，绝不切断段落/表格/代码块。
/// 三种策略：
///   chars   —— 累计字符数超过 budget 就换页（单个超大块独占一页，不硬拆）
///   blocks  —— 每页累计 blocks_per_page 个块就换页
///   heading —— 遇到 h1/h2/h3 标题就开新页（第一节允许有前置内容）
fn paginate_html(html: &str, cfg: &PaginationConfig) -> Vec<String> {
    let blocks = split_html_blocks(html);
    if blocks.is_empty() {
        return vec![String::new()];
    }
    let mut pages: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut cur_len = 0usize;
    let mut cur_blocks = 0usize;
    let mode = cfg.mode.as_str();
    for block in blocks {
        let len = visible_len(&block);
        let need_break = if !cur.is_empty() {
            match mode {
                "blocks" => cur_blocks >= cfg.blocks_per_page.max(1),
                "heading" => is_heading_block(&block),
                _ => cur_len + len > cfg.budget.max(1),
            }
        } else {
            false
        };
        if need_break {
            pages.push(std::mem::take(&mut cur));
            cur_len = 0;
            cur_blocks = 0;
        }
        cur.push_str(&block);
        cur_len += len;
        cur_blocks += 1;
    }
    if !cur.is_empty() {
        pages.push(cur);
    }
    if pages.is_empty() {
        pages.push(String::new());
    }
    pages
}

/// 导出幻灯片工具到指定文件夹。文件夹不存在则创建。
pub async fn export_tool(
    page: &Page,
    blocks: &[Block],
    ctx: &ExportContext,
    output_dir: &Path,
) -> AppResult<()> {
    tokio::fs::create_dir_all(output_dir).await?;
    let assets_dir = output_dir.join("assets");
    tokio::fs::create_dir_all(&assets_dir).await?;
    let lib_dir = output_dir.join("lib").join("reveal");
    tokio::fs::create_dir_all(&lib_dir).await?;
    let anim_dir = output_dir.join("lib").join("anim");
    tokio::fs::create_dir_all(&anim_dir).await?;

    // 逐块生成 slide
    let mut slides = Vec::with_capacity(blocks.len());
    for (i, block) in blocks.iter().enumerate() {
        if block.kind == BlockType::Divider {
            continue;
        }
        let is_audio = block.image_path.as_deref().map(is_audio).unwrap_or(false);
        let image = if is_audio {
            None
        } else if let Some(rel) = block.image_path.as_deref() {
            copy_asset(
                &ctx.app_data_dir,
                rel,
                &assets_dir,
                &format!("img{}", i + 1),
            )
            .await?
        } else {
            None
        };
        let html = match block.kind {
            BlockType::Text => render_markdown(block.content_text.as_deref().unwrap_or("")),
            BlockType::Image if is_audio => {
                "<p class='slide-note'>（音频块，幻灯片中不内嵌）</p>".to_string()
            }
            _ => String::new(),
        };
        // 文本块按配置切成多个子页（垂直堆叠）；其它块保持单页。
        let page_cfg = PaginationConfig::default();
        let pages: Vec<String> = if block.kind == BlockType::Text && !html.is_empty() {
            paginate_html(&html, &page_cfg)
        } else {
            vec![html]
        };
        let sub_count = pages.len();
        let base_title = derive_title(block, i);
        let free = if block.free_layer != 0 && block.pos_w > 0.0 {
            Some(FreeGeom {
                x: block.pos_x,
                y: block.pos_y,
                w: block.pos_w,
                z: block.pos_z,
            })
        } else {
            None
        };
        for (sub_index, page_html) in pages.into_iter().enumerate() {
            // 图片/自由层只挂到第一个子页，避免重复绘制
            let (page_image, page_free) = if sub_index == 0 {
                (image.clone(), free.clone())
            } else {
                (None, None)
            };
            let title = if sub_count > 1 {
                format!("{}（{}/{}）", base_title, sub_index + 1, sub_count)
            } else {
                base_title.clone()
            };
            slides.push(Slide {
                id: if sub_index == 0 {
                    block.id
                } else {
                    -(block.id * 1000 + sub_index as i64)
                },
                title,
                html: page_html,
                image: page_image,
                image_behind: sub_index == 0 && block.free_layer != 0 && block.pos_z + 10 < 0,
                kind: match block.kind {
                    BlockType::Text => "text".to_string(),
                    BlockType::Image => "image".to_string(),
                    BlockType::Divider => "divider".to_string(),
                },
                free: page_free,
                transition: String::new(),
                notes: String::new(),
                enter_anim: String::new(),
                text_scope: String::new(),
                group_id: block.id,
                sub_index,
                sub_count,
            });
        }
    }

    if slides.is_empty() {
        return Err(AppError::Export("这一页没有可导出的内容".into()));
    }

    let data = SlidesData {
        title: page.title.clone(),
        theme: "black".to_string(),
        auto_slide: 0,
        loop_slides: false,
        fx: FxConfig::default(),
        page_cfg: PaginationConfig::default(),
        slides,
    };
    let json = serde_json::to_string(&data)
        .map_err(|e| AppError::Export(format!("幻灯片数据序列化失败: {e}")))?;
    // 用 JS 赋值而非裸 JSON，避免 file:// 下 fetch 被拦。
    let data_js = format!("window.__SLIDES__ = {};\n", json);

    // 写出工具文件
    tokio::fs::write(output_dir.join("index.html"), INDEX_HTML).await?;
    tokio::fs::write(output_dir.join("editor.js"), EDITOR_JS).await?;
    tokio::fs::write(output_dir.join("editor.css"), EDITOR_CSS).await?;
    tokio::fs::write(output_dir.join("slides-data.js"), data_js).await?;

    // 写出 reveal.js 资源
    for (rel, bytes) in REVEAL_FILES {
        let dest = lib_dir.join(rel);
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(&dest, bytes).await?;
    }

    // 写出 6 款动画库
    for (name, bytes) in ANIM_FILES {
        tokio::fs::write(anim_dir.join(name), bytes).await?;
    }

    // 写出 Python 保存助手与启动脚本
    tokio::fs::write(output_dir.join("save_server.py"), SAVE_SERVER_PY).await?;
    tokio::fs::write(output_dir.join("启动保存服务.bat"), START_BAT).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::write(output_dir.join("启动保存服务.sh"), START_SH).await?;
        let sh_path = output_dir.join("启动保存服务.sh");
        let mut perms = tokio::fs::metadata(&sh_path).await?.permissions();
        perms.set_mode(0o755);
        tokio::fs::set_permissions(&sh_path, perms).await?;
    }
    #[cfg(not(unix))]
    tokio::fs::write(output_dir.join("启动保存服务.sh"), START_SH).await?;

    // 用户自定义插件目录：清单 + 说明
    let plugins_dir = output_dir.join("plugins");
    tokio::fs::create_dir_all(&plugins_dir).await?;
    tokio::fs::write(plugins_dir.join("manifest.js"), PLUGINS_MANIFEST).await?;
    tokio::fs::write(plugins_dir.join("README.txt"), PLUGINS_README).await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reveal_files_embedded() {
        assert!(REVEAL_FILES.len() >= 10, "应内嵌足够多的 reveal 资源");
        assert!(REVEAL_FILES.iter().any(|(p, _)| *p == "reveal.js"));
        assert!(REVEAL_FILES.iter().any(|(p, _)| *p == "reveal.css"));
        for (_, bytes) in REVEAL_FILES {
            assert!(!bytes.is_empty(), "内嵌资源不应为空");
        }
    }

    #[test]
    fn anim_files_embedded() {
        assert_eq!(ANIM_FILES.len(), 6, "应内嵌 6 款动画库");
        for name in [
            "animate.min.css",
            "gsap.min.js",
            "anime.min.js",
            "confetti.browser.min.js",
            "typed.umd.js",
            "particles.min.js",
        ] {
            assert!(
                ANIM_FILES.iter().any(|(p, _)| *p == name),
                "缺少动画库 {name}"
            );
        }
        for (_, bytes) in ANIM_FILES {
            assert!(!bytes.is_empty(), "动画库不应为空");
        }
        assert!(
            SAVE_SERVER_PY.contains("http.server"),
            "保存助手应只依赖标准库"
        );
        assert!(SAVE_SERVER_PY.contains("/save"), "保存助手应有 /save 接口");
    }

    #[test]
    fn split_html_blocks_keeps_nested_intact() {
        // 列表、表格、代码块里的嵌套标签不能被切断
        let html = "<p>开头</p><ul><li>一</li><li>二</li></ul><table><tr><td>格</td></tr></table><pre><code>x</code></pre>";
        let blocks = split_html_blocks(html);
        assert_eq!(blocks.len(), 4, "应切成 4 个顶层块: {blocks:?}");
        assert!(
            blocks[1].starts_with("<ul>") && blocks[1].ends_with("</ul>"),
            "列表应完整"
        );
        assert!(
            blocks[2].starts_with("<table>") && blocks[2].ends_with("</table>"),
            "表格应完整"
        );
        assert!(
            blocks[3].starts_with("<pre>") && blocks[3].ends_with("</pre>"),
            "代码块应完整"
        );
        assert_eq!(blocks.concat(), html, "切分后拼回应与原文一致");
    }

    #[test]
    fn paginate_html_splits_long_content() {
        // 20 个段落，每段约 50 字，预算 300 → 应分成多页，且每页都不超预算太多
        let mut html = String::new();
        for i in 0..20 {
            html.push_str(&format!("<p>{}</p>", "内".repeat(50) + &i.to_string()));
        }
        let cfg = PaginationConfig {
            mode: "chars".into(),
            budget: 300,
            blocks_per_page: 4,
        };
        let pages = paginate_html(&html, &cfg);
        assert!(pages.len() >= 3, "应切成至少 3 页，实际 {}", pages.len());
        // 每页内容拼回 = 原文（无丢失）
        assert_eq!(pages.concat(), html, "分页后内容不能丢失");
        for p in &pages {
            assert!(
                visible_len(p) <= 310,
                "单页不应明显超预算: {}",
                visible_len(p)
            );
        }
    }

    #[test]
    fn paginate_html_single_big_block_not_broken() {
        // 单个超大表格独占一页，不被硬拆
        let mut html = String::from("<table>");
        for _ in 0..40 {
            html.push_str("<tr><td>单元格内容</td></tr>");
        }
        html.push_str("</table>");
        let cfg = PaginationConfig {
            mode: "chars".into(),
            budget: 100,
            blocks_per_page: 4,
        };
        let pages = paginate_html(&html, &cfg);
        assert_eq!(pages.len(), 1, "单个块应独占一页，不硬拆");
        assert!(pages[0].starts_with("<table>") && pages[0].ends_with("</table>"));
    }

    #[test]
    fn paginate_html_blocks_and_heading_modes() {
        let html = "<p>开场</p><h2>第一节</h2><p>A</p><p>B</p><h2>第二节</h2><p>C</p><p>D</p>";
        // blocks 策略：每页 2 个块
        let cfg_blocks = PaginationConfig {
            mode: "blocks".into(),
            budget: 600,
            blocks_per_page: 2,
        };
        let pb = paginate_html(&html, &cfg_blocks);
        assert_eq!(pb.len(), 4, "8 个块 / 每页 2 块 = 4 页，实际 {}", pb.len());
        assert_eq!(pb.concat(), html, "blocks 策略不应丢内容");
        // heading 策略：遇到 h2 开新页 → 应切成 3 页（开场+第一节 / 第二节前的合并需看实现）
        let cfg_head = PaginationConfig {
            mode: "heading".into(),
            budget: 600,
            blocks_per_page: 4,
        };
        let ph = paginate_html(&html, &cfg_head);
        assert_eq!(ph.len(), 3, "heading 策略应切成 3 页，实际 {}", ph.len());
        assert_eq!(ph.concat(), html, "heading 策略不应丢内容");
        // 每组以标题起始：开场独立成首页，其后每页从 h2 开始
        assert!(ph[0].starts_with("<p>开场"), "首页应为开场: {}", ph[0]);
        assert!(
            ph[1].starts_with("<h2>第一节"),
            "第二页应从第一节标题开始: {}",
            ph[1]
        );
        assert!(
            ph[2].starts_with("<h2>第二节"),
            "第三页应从第二节标题开始: {}",
            ph[2]
        );
    }

    #[test]
    fn derive_title_from_markdown() {
        let block = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Text,
            content_text: Some("# 第一章 认识剪贴板\n正文内容".into()),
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
        let t = derive_title(&block, 0);
        assert!(t.contains("第一章"), "标题: {t}");
        assert!(!t.contains('#'), "不应含 markdown 标记: {t}");
    }

    #[test]
    fn derive_title_fallback() {
        let block = Block {
            id: 1,
            page_id: 1,
            kind: BlockType::Image,
            content_text: None,
            image_path: Some("assets/x.png".into()),
            sort_key: 0.0,
            free_layer: 0,
            pos_x: 0.0,
            pos_y: 0.0,
            pos_w: 0.0,
            pos_z: 0,
            created_at: 0,
            updated_at: 0,
        };
        assert_eq!(derive_title(&block, 2), "第 3 页");
    }

    #[test]
    fn slide_data_serializes() {
        let data = SlidesData {
            title: "测试".into(),
            theme: "black".into(),
            auto_slide: 4000,
            loop_slides: true,
            fx: FxConfig::default(),
            page_cfg: PaginationConfig::default(),
            slides: vec![Slide {
                id: 1,
                title: "A".into(),
                html: "<p>x</p>".into(),
                image: None,
                image_behind: false,
                kind: "text".into(),
                free: None,
                transition: String::new(),
                notes: String::new(),
                enter_anim: String::new(),
                text_scope: String::new(),
                group_id: 1,
                sub_index: 0,
                sub_count: 1,
            }],
        };
        let json = serde_json::to_string(&data).unwrap();
        assert!(json.contains("\"slides\""));
        assert!(json.contains("auto_slide"));
        assert!(json.contains("\"fx\""));
        assert!(json.contains("particlesDensity"));
        assert!(json.contains("group_id"));
        assert!(json.contains("\"pagination\""), "应导出分页配置");
        assert!(
            json.contains("\"blocksPerPage\""),
            "分页配置字段命名应对齐工具端"
        );
    }

    /// 真实导出一次：验证文件夹结构完整、每块一张 slide、reveal 资源写出。
    #[tokio::test]
    async fn export_tool_writes_complete_folder() {
        let tmp = std::env::temp_dir().join(format!("slideshow_test_{}", uuid::Uuid::new_v4()));
        let page = Page {
            id: 1,
            title: "演示".into(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        };
        let mk = |id: i64, text: &str| Block {
            id,
            page_id: 1,
            kind: BlockType::Text,
            content_text: Some(text.into()),
            image_path: None,
            sort_key: id as f64,
            free_layer: 0,
            pos_x: 0.0,
            pos_y: 0.0,
            pos_w: 0.0,
            pos_z: 0,
            created_at: 0,
            updated_at: 0,
        };
        let blocks = vec![
            mk(1, "# 第一页\n内容A"),
            mk(2, "## 第二页\n内容B"),
            Block {
                id: 3,
                page_id: 1,
                kind: BlockType::Divider,
                content_text: None,
                image_path: None,
                sort_key: 3.0,
                free_layer: 0,
                pos_x: 0.0,
                pos_y: 0.0,
                pos_w: 0.0,
                pos_z: 0,
                created_at: 0,
                updated_at: 0,
            },
            mk(4, "第三页内容C"),
        ];
        let ctx = ExportContext {
            app_data_dir: tmp.join("data"),
        };
        let out = tmp.join("tool");
        export_tool(&page, &blocks, &ctx, &out).await.unwrap();

        // 顶层工具文件
        for f in ["index.html", "editor.js", "editor.css", "slides-data.js"] {
            assert!(out.join(f).exists(), "缺少 {f}");
        }
        // reveal 资源
        assert!(out.join("lib/reveal/reveal.js").exists());
        assert!(out.join("lib/reveal/reveal.css").exists());
        assert!(out.join("lib/reveal/theme/black.css").exists());
        assert!(out.join("lib/reveal/plugin/notes.js").exists());
        // 6 款动画库
        for f in [
            "animate.min.css",
            "gsap.min.js",
            "anime.min.js",
            "confetti.browser.min.js",
            "typed.umd.js",
            "particles.min.js",
        ] {
            assert!(out.join("lib/anim").join(f).exists(), "缺少动画库 {f}");
        }
        // Python 保存助手与启动脚本
        assert!(out.join("save_server.py").exists());
        assert!(out.join("启动保存服务.bat").exists());
        assert!(out.join("启动保存服务.sh").exists());
        // 插件目录
        assert!(out.join("plugins/manifest.js").exists());
        assert!(out.join("plugins/README.txt").exists());
        // 数据：3 个文本块（分隔线被跳过），顺序正确
        let data_js = tokio::fs::read_to_string(out.join("slides-data.js"))
            .await
            .unwrap();
        assert!(data_js.contains("第一页"), "数据里应有第一页");
        assert!(data_js.contains("第三页内容C"), "数据里应有第三页");
        let slide_count = data_js.matches("\"id\":").count();
        assert_eq!(slide_count, 3, "应产出 3 张幻灯片，实际 {slide_count}");
        // 数据里不应残留占位符
        assert!(!data_js.contains("__SLIDES__") || data_js.starts_with("window.__SLIDES__ ="));

        let _ = tokio::fs::remove_dir_all(&tmp);
    }
}
