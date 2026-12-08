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

/// reveal.js 资源：(相对路径, 字节)。编译进二进制，开发/生产一致。
const REVEAL_FILES: &[(&str, &[u8])] = &[
    ("reveal.js", include_bytes!("templates/tool/reveal/reveal.js")),
    ("reveal.css", include_bytes!("templates/tool/reveal/reveal.css")),
    ("plugin/notes.js", include_bytes!("templates/tool/reveal/plugin/notes.js")),
    ("plugin/search.js", include_bytes!("templates/tool/reveal/plugin/search.js")),
    ("plugin/zoom.js", include_bytes!("templates/tool/reveal/plugin/zoom.js")),
    ("theme/black.css", include_bytes!("templates/tool/reveal/theme/black.css")),
    ("theme/white.css", include_bytes!("templates/tool/reveal/theme/white.css")),
    ("theme/solarized.css", include_bytes!("templates/tool/reveal/theme/solarized.css")),
    ("theme/moon.css", include_bytes!("templates/tool/reveal/theme/moon.css")),
    ("theme/serif.css", include_bytes!("templates/tool/reveal/theme/serif.css")),
    ("theme/simple.css", include_bytes!("templates/tool/reveal/theme/simple.css")),
    ("theme/sky.css", include_bytes!("templates/tool/reveal/theme/sky.css")),
    ("theme/beige.css", include_bytes!("templates/tool/reveal/theme/beige.css")),
    ("theme/night.css", include_bytes!("templates/tool/reveal/theme/night.css")),
    ("theme/league.css", include_bytes!("templates/tool/reveal/theme/league.css")),
    ("theme/dracula.css", include_bytes!("templates/tool/reveal/theme/dracula.css")),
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
}

#[derive(Debug, Clone, Serialize)]
struct FreeGeom {
    x: f64,
    y: f64,
    w: f64,
    z: i64,
}

#[derive(Debug, Clone, Serialize)]
struct SlidesData {
    title: String,
    theme: String,
    auto_slide: u32,
    loop_slides: bool,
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

    // 逐块生成 slide
    let mut slides = Vec::with_capacity(blocks.len());
    for (i, block) in blocks.iter().enumerate() {
        if block.kind == BlockType::Divider {
            continue;
        }
        let is_audio = block
            .image_path
            .as_deref()
            .map(is_audio)
            .unwrap_or(false);
        let image = if is_audio {
            None
        } else if let Some(rel) = block.image_path.as_deref() {
            copy_asset(&ctx.app_data_dir, rel, &assets_dir, &format!("img{}", i + 1)).await?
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
        slides.push(Slide {
            id: block.id,
            title: derive_title(block, i),
            html,
            image,
            image_behind: block.free_layer != 0 && block.pos_z + 10 < 0,
            kind: match block.kind {
                BlockType::Text => "text".to_string(),
                BlockType::Image => "image".to_string(),
                BlockType::Divider => "divider".to_string(),
            },
            free,
            transition: String::new(),
            notes: String::new(),
        });
    }

    if slides.is_empty() {
        return Err(AppError::Export("这一页没有可导出的内容".into()));
    }

    let data = SlidesData {
        title: page.title.clone(),
        theme: "black".to_string(),
        auto_slide: 0,
        loop_slides: false,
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

    // 用户自定义插件目录（放个说明，引导外挂）
    let plugins_dir = output_dir.join("plugins");
    tokio::fs::create_dir_all(&plugins_dir).await?;
    tokio::fs::write(
        plugins_dir.join("README.txt"),
        "把自定义 .js / .css 放这里，工具启动时会自动加载。\n例如：my-effect.js、my-style.css\n",
    )
    .await?;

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
            }],
        };
        let json = serde_json::to_string(&data).unwrap();
        assert!(json.contains("\"slides\""));
        assert!(json.contains("auto_slide"));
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
        let ctx = ExportContext { app_data_dir: tmp.join("data") };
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
        assert!(out.join("plugins/README.txt").exists());
        // 数据：3 个文本块（分隔线被跳过），顺序正确
        let data_js = tokio::fs::read_to_string(out.join("slides-data.js")).await.unwrap();
        assert!(data_js.contains("第一页"), "数据里应有第一页");
        assert!(data_js.contains("第三页内容C"), "数据里应有第三页");
        let slide_count = data_js.matches("\"id\":").count();
        assert_eq!(slide_count, 3, "应产出 3 张幻灯片，实际 {slide_count}");
        // 数据里不应残留占位符
        assert!(!data_js.contains("__SLIDES__") || data_js.starts_with("window.__SLIDES__ ="));

        let _ = tokio::fs::remove_dir_all(&tmp);
    }
}
