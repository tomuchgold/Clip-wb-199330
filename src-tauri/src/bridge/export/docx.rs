//! 标准 Word (.docx) 导出器：手写 ECMA-376 / OOXML 包，不依赖外部库。
//!
//! 支持：标题 / 段落 / 列表 / 引用 / 代码块 / 表格 / 分隔线 / 内嵌图片；
//! 行内：粗体、斜体、下划线、删除线、高亮、字号、颜色、字体、行内代码、链接文字。

use super::html::compress_image;
use super::{ExportContext, Exporter};
use crate::compose::types::{Block, BlockType, Page};
use crate::error::{AppError, AppResult};
use async_trait::async_trait;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

pub struct DocxExporter;

const NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_WP: &str = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[derive(Default, Clone)]
struct RunStyle {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    highlight: bool,
    size: Option<u8>,
    color: Option<String>,
    font: Option<String>,
}

#[derive(Clone)]
struct Run {
    text: String,
    style: RunStyle,
}

fn run_props(s: &RunStyle) -> String {
    let mut p = String::new();
    if s.bold {
        p.push_str("<w:b/>");
    }
    if s.italic {
        p.push_str("<w:i/>");
    }
    if s.underline {
        p.push_str("<w:u w:val=\"single\"/>");
    }
    if s.strike {
        p.push_str("<w:strike/>");
    }
    if s.highlight {
        p.push_str("<w:highlight w:val=\"yellow\"/>");
    }
    if let Some(sz) = s.size {
        p.push_str(&format!(
            "<w:sz w:val=\"{}\"/><w:szCs w:val=\"{}\"/>",
            sz, sz
        ));
    }
    if let Some(c) = &s.color {
        p.push_str(&format!("<w:color w:val=\"{}\"/>", c));
    }
    if let Some(f) = &s.font {
        let f = esc(f);
        p.push_str(&format!(
            "<w:rFonts w:ascii=\"{0}\" w:hAnsi=\"{0}\" w:eastAsia=\"{0}\" w:cs=\"{0}\"/>",
            f
        ));
    }
    if p.is_empty() {
        String::new()
    } else {
        format!("<w:rPr>{}</w:rPr>", p)
    }
}

fn run_xml(r: &Run) -> String {
    format!(
        "<w:r>{}<w:t xml:space=\"preserve\">{}</w:t></w:r>",
        run_props(&r.style),
        esc(&r.text)
    )
}

fn runs_xml(runs: &[Run]) -> String {
    runs.iter().map(run_xml).collect::<Vec<_>>().join("")
}

fn para(runs: &[Run], style: Option<&str>) -> String {
    let ppr = match style {
        Some(s) => format!("<w:pPr><w:pStyle w:val=\"{}\"/></w:pPr>", s),
        None => String::new(),
    };
    format!("<w:p>{}{}</w:p>", ppr, runs_xml(runs))
}

fn plain_runs(text: &str) -> Vec<Run> {
    vec![Run {
        text: text.to_string(),
        style: RunStyle::default(),
    }]
}

/// 把 {size:24;color:#e11d48;font:楷体} 解析为 run 样式。
fn style_from_spec(spec: &str, base: &RunStyle) -> RunStyle {
    let mut s = base.clone();
    for part in spec.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        let (key, value) = match part.split_once(':') {
            Some(p) => (p.0.trim(), p.1.trim()),
            None => continue,
        };
        match key {
            "size" => {
                if let Ok(px) = value.parse::<f64>() {
                    if (8.0..=96.0).contains(&px) {
                        s.size = Some((px * 1.5).round().clamp(16.0, 192.0) as u8);
                    }
                }
            }
            "color" => {
                let hex = value.trim_start_matches('#');
                let full = if hex.len() == 3 {
                    hex.chars()
                        .map(|c| format!("{}{}", c, c))
                        .collect::<String>()
                } else {
                    hex.to_string()
                };
                if full.len() == 6 && full.chars().all(|c| c.is_ascii_hexdigit()) {
                    s.color = Some(full.to_uppercase());
                }
            }
            "font" => s.font = Some(value.to_string()),
            _ => {}
        }
    }
    s
}

/// 行内递归解析：找到最先出现的标记，递归处理内部并应用样式。
fn parse_inline(src: &str, base: &RunStyle) -> Vec<Run> {
    if src.is_empty() {
        return vec![];
    }
    #[derive(Clone)]
    enum Mark {
        Double(char, RunStyle), // ** * __ ~~ ==
        Single(char, RunStyle), // * `
        Styled(String),         // {spec}...{/}
        Link(String),           // [label](url)
    }

    fn find_first(s: &str) -> Option<(usize, usize, Mark)> {
        let mut best: Option<(usize, usize, Mark)> = None;
        // 按字符边界遍历，避免中文等多字节字符被从中间切开
        for (i, ch) in s.char_indices() {
            let mut found: Option<(usize, Mark)> = None;
            if s.is_char_boundary(i + 1) && s.is_char_boundary(i + 2) {
                let two = &s[i..i + 2];
                let st = match two {
                    "**" => Some(RunStyle {
                        bold: true,
                        ..Default::default()
                    }),
                    "__" => Some(RunStyle {
                        underline: true,
                        ..Default::default()
                    }),
                    "~~" => Some(RunStyle {
                        strike: true,
                        ..Default::default()
                    }),
                    "==" => Some(RunStyle {
                        highlight: true,
                        ..Default::default()
                    }),
                    _ => None,
                };
                if let Some(style) = st {
                    if let Some(end) = s[i + 2..].find(two) {
                        found = Some((
                            i + 2 + end + 2,
                            Mark::Double(two.chars().next().unwrap(), style),
                        ));
                    }
                }
            }
            if found.is_none() && ch == '*' && s.is_char_boundary(i + 1) {
                if let Some(end) = s[i + 1..].find('*') {
                    found = Some((
                        i + 1 + end + 1,
                        Mark::Single(
                            '*',
                            RunStyle {
                                italic: true,
                                ..Default::default()
                            },
                        ),
                    ));
                }
            }
            if found.is_none() && ch == '`' && s.is_char_boundary(i + 1) {
                let mut st = RunStyle::default();
                st.font = Some("Consolas".into());
                st.color = Some("334155".into());
                if let Some(end) = s[i + 1..].find('`') {
                    found = Some((i + 1 + end + 1, Mark::Single('`', st)));
                }
            }
            if found.is_none() && ch == '{' && s.is_char_boundary(i + 1) {
                if let Some(spec_end) = s[i + 1..].find('}') {
                    let spec_end = i + 1 + spec_end;
                    if s.is_char_boundary(spec_end + 1) {
                        if let Some(close) = s[spec_end + 1..].find("{/}") {
                            let close = spec_end + 1 + close;
                            found = Some((close + 3, Mark::Styled(s[i + 1..spec_end].to_string())));
                        }
                    }
                }
            }
            if found.is_none() && ch == '[' && s.is_char_boundary(i + 1) {
                if let Some(rb) = s[i + 1..].find(']') {
                    let rb = i + 1 + rb;
                    if s.is_char_boundary(rb + 1) {
                        let after = &s[rb + 1..];
                        if after.starts_with("(http") {
                            if let Some(paren) = after.find(')') {
                                found = Some((
                                    rb + 1 + paren + 1,
                                    Mark::Link(s[i + 1..rb].to_string()),
                                ));
                            }
                        }
                    }
                }
            }
            if let Some((end, mark)) = found {
                if best.as_ref().map(|b| end < b.0).unwrap_or(true) {
                    best = Some((i, end, mark));
                }
            }
        }
        best.map(|(start, end, mark)| (start, end - start, mark))
    }

    match find_first(src) {
        None => vec![Run {
            text: src.to_string(),
            style: base.clone(),
        }],
        Some((pos, total_len, mark)) => {
            let mut out = Vec::new();
            if pos > 0 {
                out.push(Run {
                    text: src[..pos].to_string(),
                    style: base.clone(),
                });
            }
            let (body, rest, inner_style) = match mark {
                Mark::Double(_, st) => {
                    let body = src[pos + 2..pos + total_len - 2].to_string();
                    let rest = &src[pos + total_len..];
                    let merged = RunStyle {
                        bold: st.bold || base.bold,
                        italic: st.italic || base.italic,
                        underline: st.underline || base.underline,
                        strike: st.strike || base.strike,
                        highlight: st.highlight || base.highlight,
                        size: st.size.or(base.size.clone()),
                        color: st.color.or_else(|| base.color.clone()),
                        font: st.font.or_else(|| base.font.clone()),
                    };
                    (body, rest, merged)
                }
                Mark::Single(_, st) => {
                    let body = src[pos + 1..pos + total_len - 1].to_string();
                    let rest = &src[pos + total_len..];
                    let merged = RunStyle {
                        bold: base.bold,
                        italic: base.italic || st.italic,
                        underline: base.underline,
                        strike: base.strike,
                        highlight: base.highlight,
                        size: base.size.clone(),
                        color: st.color.or_else(|| base.color.clone()),
                        font: st.font.or_else(|| base.font.clone()),
                    };
                    (body, rest, merged)
                }
                Mark::Styled(spec) => {
                    let body = src[pos + spec.len() + 2..pos + total_len - 3].to_string();
                    let rest = &src[pos + total_len..];
                    (body, rest, style_from_spec(&spec, base))
                }
                Mark::Link(label) => {
                    let rest = &src[pos + total_len..];
                    let mut st = base.clone();
                    st.underline = true;
                    st.color = Some("2563EB".into());
                    (label, rest, st)
                }
            };
            out.extend(parse_inline(&body, &inner_style));
            out.extend(parse_inline(rest, base));
            out
        }
    }
}

#[derive(Clone)]
enum MdBlock {
    Heading(u8, String),
    Para(String),
    List(Vec<String>),
    Quote(String),
    Code(String),
    Table(Vec<String>, Vec<Vec<String>>),
    Divider,
}

fn cells(line: &str) -> Vec<String> {
    let t = line.trim();
    let t = t.strip_prefix('|').unwrap_or(t);
    let t = t.strip_suffix('|').unwrap_or(t);
    t.split('|').map(|c| c.trim().to_string()).collect()
}

fn is_sep(line: &str) -> bool {
    let c = cells(line);
    !c.is_empty()
        && c.iter()
            .all(|x| x.len() >= 3 && x.chars().all(|ch| ch == '-' || ch == ':'))
}

fn parse_blocks(text: &str) -> Vec<MdBlock> {
    // TSV 表格整块识别：与前端 TsvTableEditor / HTML 导出保持同一规则
    let nonempty: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    if nonempty.len() >= 2 && nonempty.iter().filter(|l| l.contains('\t')).count() >= 2 {
        let rows: Vec<Vec<String>> = text
            .lines()
            .map(|line| line.split('\t').map(|c| c.to_string()).collect())
            .collect();
        let head = rows.first().cloned().unwrap_or_default();
        let body = rows.into_iter().skip(1).collect();
        return vec![MdBlock::Table(head, body)];
    }
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let t = lines[i].trim();
        if t.starts_with("```") {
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
            out.push(MdBlock::Code(code));
            continue;
        }
        if t.starts_with('|')
            && i + 1 < lines.len()
            && lines[i + 1].trim().starts_with('|')
            && is_sep(lines[i + 1])
        {
            let head = cells(t);
            i += 2;
            let mut rows = Vec::new();
            while i < lines.len() && lines[i].trim().starts_with('|') {
                rows.push(cells(lines[i]));
                i += 1;
            }
            out.push(MdBlock::Table(head, rows));
            continue;
        }
        if t.starts_with("### ") {
            out.push(MdBlock::Heading(3, t[4..].to_string()));
        } else if t.starts_with("## ") {
            out.push(MdBlock::Heading(2, t[3..].to_string()));
        } else if t.starts_with("# ") {
            out.push(MdBlock::Heading(2, t[2..].to_string()));
        } else if t.starts_with("> ") {
            out.push(MdBlock::Quote(t[2..].to_string()));
        } else if t == "-" || t.starts_with("- ") {
            let mut items = Vec::new();
            while i < lines.len() {
                let x = lines[i].trim();
                if x == "-" || x.starts_with("- ") {
                    items.push(x.trim_start_matches('-').trim_start().to_string());
                    i += 1;
                } else {
                    break;
                }
            }
            out.push(MdBlock::List(items));
            continue;
        } else if t.is_empty() {
            // skip
        } else {
            out.push(MdBlock::Para(lines[i].to_string()));
        }
        i += 1;
    }
    out
}

fn borders() -> String {
    let mut s = String::from("<w:tblBorders>");
    for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
        s.push_str(&format!(
            "<w:{} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"CBD5E1\"/>",
            side
        ));
    }
    s.push_str("</w:tblBorders>");
    s
}

fn table_xml(head: &[String], rows: &[Vec<String>]) -> String {
    let mut s = String::from("<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/>");
    s.push_str(&borders());
    s.push_str("</w:tblPr>");

    let mut all = vec![head.to_vec()];
    all.extend_from_slice(rows);
    for (ri, row) in all.iter().enumerate() {
        s.push_str("<w:tr>");
        for cell in row {
            let mut runs = parse_inline(cell, &RunStyle::default());
            if ri == 0 {
                for r in &mut runs {
                    r.style.bold = true;
                }
            }
            s.push_str("<w:tc><w:tcPr><w:tcW w:w=\"2600\" w:type=\"dxa\"/><w:vAlign w:val=\"center\"/></w:tcPr>");
            s.push_str(&para(&runs, None));
            s.push_str("</w:tc>");
        }
        s.push_str("</w:tr>");
    }
    s.push_str("</w:tbl>");
    s
}

fn quote_para(text: &str) -> String {
    let runs = parse_inline(text, &RunStyle::default());
    format!(
        "<w:p><w:pPr><w:pStyle w:val=\"Quote\"/><w:ind w:left=\"480\"/><w:pBdr><w:left w:val=\"single\" w:sz=\"18\" w:space=\"8\" w:color=\"94A3B8\"/></w:pBdr></w:pPr>{}</w:p>",
        runs_xml(&runs)
    )
}

fn code_para(text: &str) -> String {
    let mut st = RunStyle::default();
    st.font = Some("Consolas".into());
    st.color = Some("0F172A".into());
    st.size = Some(21);
    let mut out = String::new();
    for line in text.trim_end_matches('\n').split('\n') {
        out.push_str(&para(
            &[Run {
                text: line.to_string(),
                style: st.clone(),
            }],
            Some("CodeBlock"),
        ));
    }
    out
}

fn list_para(text: &str) -> String {
    let runs = parse_inline(text, &RunStyle::default());
    format!(
        "<w:p><w:pPr><w:pStyle w:val=\"ListParagraph\"/><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr></w:pPr>{}</w:p>",
        runs_xml(&runs)
    )
}

fn divider_para() -> String {
    "<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"CBD5E1\"/></w:pBdr></w:pPr></w:p>".to_string()
}

/// 生成 drawing XML，返回（drawing, 媒体文件名, 字节）
async fn image_payload(
    app_data_dir: &Path,
    relative: &str,
    doc_pr_id: usize,
    rel_id: &str,
) -> AppResult<Option<(String, String, Vec<u8>)>> {
    let path = if Path::new(relative).is_absolute() {
        PathBuf::from(relative)
    } else {
        app_data_dir.join(relative)
    };
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(ext.as_str(), "mp3" | "m4a" | "wav" | "ogg" | "flac" | "aac") {
        return Ok(None); // 音频暂不内嵌 Word
    }
    let raw = tokio::fs::read(&path).await?;
    let (final_ext, bytes) = if raw.len() as u64 > 5 * 1024 * 1024 {
        compress_image(&raw).unwrap_or(("png".into(), raw))
    } else {
        (ext.clone(), raw)
    };
    let img = image::load_from_memory(&bytes)
        .map_err(|e| AppError::Invalid(format!("docx 图片无法识别: {e}")))?;
    let (w_px, h_px) = (img.width() as f64, img.height() as f64);
    let max_w = 6.0 * 914400.0; // 6 英寸，A4 页边距内
    let scale = (max_w / (w_px * 9525.0)).min(1.0);
    let cx = (w_px * 9525.0 * scale).round() as u64;
    let cy = (h_px * 9525.0 * scale).round() as u64;
    let media_name = format!("image{}.{}", doc_pr_id, final_ext);
    let drawing = format!(
        concat!(
            "<w:p><w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\">",
            "<wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>",
            "<wp:docPr id=\"{id}\" name=\"Picture {id}\"/>",
            "<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a=\"{a}\" noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>",
            "<a:graphic xmlns:a=\"{a}\"><a:graphicData uri=\"{pic}\">",
            "<pic:pic xmlns:pic=\"{pic}\">",
            "<pic:nvPicPr><pic:cNvPr id=\"0\" name=\"{media}\"/><pic:cNvPicPr/></pic:nvPicPr>",
            "<pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>",
            "<pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm>",
            "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr>",
            "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
        ),
        cx = cx,
        cy = cy,
        id = doc_pr_id,
        a = NS_A,
        pic = NS_PIC,
        media = esc(&media_name),
        rid = rel_id,
    );
    Ok(Some((drawing, media_name, bytes)))
}

const CONTENT_TYPES: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
    "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">",
    "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>",
    "<Default Extension=\"xml\" ContentType=\"application/xml\"/>",
    "<Default Extension=\"png\" ContentType=\"image/png\"/>",
    "<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/>",
    "<Default Extension=\"jpg\" ContentType=\"image/jpeg\"/>",
    "<Default Extension=\"gif\" ContentType=\"image/gif\"/>",
    "<Default Extension=\"webp\" ContentType=\"image/webp\"/>",
    "<Default Extension=\"bmp\" ContentType=\"image/bmp\"/>",
    "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>",
    "<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>",
    "<Override PartName=\"/word/numbering.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml\"/>",
    "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>",
    "<Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/>",
    "</Types>"
);

const ROOT_RELS: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">",
    "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>",
    "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/>",
    "<Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties\" Target=\"docProps/app.xml\"/>",
    "</Relationships>"
);

fn styles_xml() -> String {
    format!(concat!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
        "<w:styles xmlns:w=\"{w}\">",
        "<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"SimSun\" w:cs=\"Calibri\"/><w:sz w:val=\"21\"/><w:szCs w:val=\"21\"/></w:rPr></w:rPrDefault>",
        "<w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"312\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>",
        "<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style>",
        "<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:spacing w:before=\"240\" w:after=\"120\"/><w:outlineLvl w:val=\"0\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"32\"/><w:color w:val=\"0F172A\"/></w:rPr></w:style>",
        "<w:style w:type=\"paragraph\" w:styleId=\"Heading2\"><w:name w:val=\"heading 2\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:spacing w:before=\"200\" w:after=\"100\"/><w:outlineLvl w:val=\"1\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"27\"/><w:color w:val=\"1E293B\"/></w:rPr></w:style>",
        "<w:style w:type=\"paragraph\" w:styleId=\"Quote\"><w:name w:val=\"Quote\"/><w:basedOn w:val=\"Normal\"/><w:rPr><w:i/><w:color w:val=\"475569\"/></w:rPr></w:style>",
        "<w:style w:type=\"paragraph\" w:styleId=\"CodeBlock\"><w:name w:val=\"Code Block\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:shd w:val=\"clear\" w:fill=\"F1F5F9\"/><w:ind w:left=\"240\"/></w:pPr></w:style>",
        "<w:style w:type=\"paragraph\" w:styleId=\"ListParagraph\"><w:name w:val=\"List Paragraph\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:ind w:left=\"720\"/></w:pPr></w:style>",
        "</w:styles>"
    ), w = NS_W)
}

fn numbering_xml() -> String {
    format!(concat!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
        "<w:numbering xmlns:w=\"{w}\">",
        "<w:abstractNum w:abstractNumId=\"0\"><w:multiLevelType w:val=\"singleLevel\"/>",
        "<w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"bullet\"/><w:lvlText w:val=\"•\"/><w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"720\" w:hanging=\"360\"/></w:pPr><w:rPr><w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\"/></w:rPr></w:lvl>",
        "</w:abstractNum>",
        "<w:num w:numId=\"1\"><w:abstractNumId w:val=\"0\"/></w:num>",
        "</w:numbering>"
    ), w = NS_W)
}

fn core_xml(title: &str) -> String {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    format!(concat!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
        "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\"",
        " xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\"",
        " xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">",
        "<dc:title>{title}</dc:title><dc:creator>clip19933027884</dc:creator>",
        "<cp:lastModifiedBy>clip19933027884</cp:lastModifiedBy>",
        "<dcterms:created xsi:type=\"dcterms:W3CDTF\">{now}</dcterms:created>",
        "<dcterms:modified xsi:type=\"dcterms:W3CDTF\">{now}</dcterms:modified>",
        "</cp:coreProperties>"
    ), title = esc(title), now = now)
}

const APP_XML: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
    "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\">",
    "<Application>clip19933027884</Application></Properties>"
);

#[async_trait]
impl Exporter for DocxExporter {
    fn name(&self) -> &'static str {
        "docx"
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

        let mut body = String::new();
        let mut media: Vec<(String, Vec<u8>)> = Vec::new();
        let mut rels = String::from(concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">",
            "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>",
            "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering\" Target=\"numbering.xml\"/>"
        ));
        let mut pic_id = 1usize;

        body.push_str(&para(
            &[Run {
                text: page.title.clone(),
                style: RunStyle {
                    bold: true,
                    size: Some(48),
                    ..Default::default()
                },
            }],
            Some("Heading1"),
        ));

        // 自由层图片脱离流式；Word 本身是流式文档，无法表达绝对坐标，
        // 这里按 z 层级顺序追加到文末，并明确标注，避免顺序错乱。
        let mut free_pics: Vec<&Block> = Vec::new();
        for block in blocks {
            if block.free_layer != 0 && block.kind == BlockType::Image {
                free_pics.push(block);
                continue;
            }
            match block.kind {
                BlockType::Divider => body.push_str(&divider_para()),
                BlockType::Text => {
                    for md in parse_blocks(block.content_text.as_deref().unwrap_or("")) {
                        match md {
                            MdBlock::Heading(level, t) => {
                                let style = if level >= 3 { "Heading2" } else { "Heading1" };
                                body.push_str(&para(
                                    &parse_inline(&t, &RunStyle::default()),
                                    Some(style),
                                ));
                            }
                            MdBlock::Para(t) => {
                                body.push_str(&para(&parse_inline(&t, &RunStyle::default()), None))
                            }
                            MdBlock::List(items) => {
                                for item in items {
                                    body.push_str(&list_para(&item));
                                }
                            }
                            MdBlock::Quote(t) => body.push_str(&quote_para(&t)),
                            MdBlock::Code(c) => body.push_str(&code_para(&c)),
                            MdBlock::Table(h, r) => body.push_str(&table_xml(&h, &r)),
                            MdBlock::Divider => body.push_str(&divider_para()),
                        }
                    }
                    // 图文合并块：文字之后附上图片，避免 Word 导出丢图
                    if let Some(rel) = block.image_path.as_deref() {
                        if !rel.is_empty() {
                            let rel_id = format!("rIdImg{}", pic_id);
                            if let Some((drawing, name, bytes)) =
                                image_payload(&ctx.app_data_dir, rel, pic_id, &rel_id).await?
                            {
                                body.push_str(&drawing);
                                rels.push_str(&format!(
                                    "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/{name}\"/>",
                                    rid = rel_id,
                                    name = name,
                                ));
                                media.push((name, bytes));
                                pic_id += 1;
                            }
                        }
                    }
                }
                BlockType::Image => {
                    if let Some(rel) = block.image_path.as_deref() {
                        if !rel.is_empty() {
                            let rel_id = format!("rIdImg{}", pic_id);
                            match image_payload(&ctx.app_data_dir, rel, pic_id, &rel_id).await? {
                                Some((drawing, name, bytes)) => {
                                    body.push_str(&drawing);
                                    rels.push_str(&format!(
                                        "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/{name}\"/>",
                                        rid = rel_id,
                                        name = name,
                                    ));
                                    media.push((name, bytes));
                                    pic_id += 1;
                                }
                                None => {
                                    body.push_str(&para(
                                        &plain_runs("（音频文件，Word 文档中不内嵌）"),
                                        None,
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        if !free_pics.is_empty() {
            free_pics.sort_by_key(|b| b.pos_z);
            body.push_str(&para(
                &plain_runs("【自由层图片】Word 为流式文档，以下按图层顺序排列"),
                None,
            ));
            for block in free_pics {
                if let Some(rel) = block.image_path.as_deref() {
                    if rel.is_empty() {
                        continue;
                    }
                    let rel_id = format!("rIdImg{}", pic_id);
                    if let Some((drawing, name, bytes)) =
                        image_payload(&ctx.app_data_dir, rel, pic_id, &rel_id).await?
                    {
                        body.push_str(&drawing);
                        rels.push_str(&format!(
                            "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"media/{name}\"/>",
                            rid = rel_id,
                            name = name,
                        ));
                        media.push((name, bytes));
                        pic_id += 1;
                    }
                }
            }
        }
        rels.push_str("</Relationships>");

        let document = format!(concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
            "<w:document xmlns:w=\"{w}\" xmlns:r=\"{r}\" xmlns:wp=\"{wp}\" xmlns:a=\"{a}\" xmlns:pic=\"{pic}\">",
            "<w:body>{body}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/>",
            "<w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/>",
            "</w:sectPr></w:body></w:document>"
        ),
            w = NS_W, r = NS_R, wp = NS_WP, a = NS_A, pic = NS_PIC, body = body
        );

        let buf = Cursor::new(Vec::new());
        let mut zip = ZipWriter::new(buf);
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(0o644);
        let add =
            |zip: &mut ZipWriter<Cursor<Vec<u8>>>, name: &str, content: &[u8]| -> AppResult<()> {
                zip.start_file(name, options)
                    .map_err(|e| AppError::Invalid(format!("docx 打包失败: {e}")))?;
                zip.write_all(content)
                    .map_err(|e| AppError::Invalid(format!("docx 写入失败: {e}")))?;
                Ok(())
            };
        add(&mut zip, "[Content_Types].xml", CONTENT_TYPES.as_bytes())?;
        add(&mut zip, "_rels/.rels", ROOT_RELS.as_bytes())?;
        add(&mut zip, "word/document.xml", document.as_bytes())?;
        add(&mut zip, "word/styles.xml", styles_xml().as_bytes())?;
        add(&mut zip, "word/numbering.xml", numbering_xml().as_bytes())?;
        add(&mut zip, "word/_rels/document.xml.rels", rels.as_bytes())?;
        add(
            &mut zip,
            "docProps/core.xml",
            core_xml(&page.title).as_bytes(),
        )?;
        add(&mut zip, "docProps/app.xml", APP_XML.as_bytes())?;
        for (name, bytes) in &media {
            add(&mut zip, &format!("word/media/{}", name), bytes)?;
        }
        let done = zip
            .finish()
            .map_err(|e| AppError::Invalid(format!("docx 收尾失败: {e}")))?;
        tokio::fs::write(output, done.into_inner()).await?;
        Ok(())
    }
}

#[cfg(test)]
mod docx_tests {
    use super::*;

    #[test]
    fn inline_styles() {
        let base = RunStyle::default();
        let runs = parse_inline("前**粗体**中*斜体*后", &base);
        let text: String = runs.iter().map(|r| r.text.as_str()).collect();
        assert_eq!(text, "前粗体中斜体后");
        assert!(runs.iter().any(|r| r.text == "粗体" && r.style.bold));
        assert!(runs.iter().any(|r| r.text == "斜体" && r.style.italic));
    }

    #[test]
    fn styled_span() {
        let runs = parse_inline("{size:24;color:#e11d48}红色{/}", &RunStyle::default());
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].text, "红色");
        assert_eq!(runs[0].style.size, Some(36));
        assert_eq!(runs[0].style.color.as_deref(), Some("E11D48"));
    }

    #[test]
    fn table_blocks() {
        let blocks = parse_blocks("| A | B |\n| --- | --- |\n| 1 | 2 |");
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            MdBlock::Table(h, r) => {
                assert_eq!(h, &vec!["A".to_string(), "B".to_string()]);
                assert_eq!(r.len(), 1);
            }
            _ => panic!("应为表格"),
        }
    }

    #[test]
    fn tsv_table_blocks() {
        let blocks = parse_blocks("\t列A\t列B\n行1\t1\t2");
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            MdBlock::Table(h, r) => {
                assert_eq!(h.len(), 3);
                assert_eq!(h[1], "列A");
                assert_eq!(r.len(), 1);
                assert_eq!(r[0][2], "2");
            }
            _ => panic!("TSV 应为表格"),
        }
    }

    #[test]
    fn escapes_xml() {
        assert_eq!(esc("a<b>&\"'"), "a&lt;b&gt;&amp;&quot;&apos;");
    }

    /// 生成一个真实 docx 供外部（python-docx / Word）校验 OOXML 合法性。
    #[tokio::test]
    async fn generate_sample_docx() {
        use crate::compose::types::{Block, Page};
        let page = Page {
            id: 1,
            title: "clip199 导出示例".into(),
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        };
        let mk = |id: i64, kind: BlockType, text: &str| Block {
            id,
            page_id: 1,
            kind,
            content_text: if text.is_empty() {
                None
            } else {
                Some(text.into())
            },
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
            mk(1, BlockType::Text, "## 一、富文本\n这是**粗体**、*斜体*、__下划线__、~~删除线~~、==高亮==。\n{size:24;color:#e11d48;font:楷体}这是红色大字楷体{/}"),
            mk(2, BlockType::Text, "## 二、列表\n- 第一项\n- 第二项 **重点**\n> 这是一段引用"),
            mk(3, BlockType::Text, "## 三、表格\n| 项目 | 数值 | 说明 |\n| --- | --- | --- |\n| 甲 | 12 | **通过** |\n| 乙 | 34 | 普通 |"),
            mk(4, BlockType::Text, "## 四、代码\n```\nlet x = 1;\n```"),
            mk(5, BlockType::Divider, ""),
            mk(6, BlockType::Text, "段落结尾，链接示例：[官网](https://example.com)"),
        ];
        let ctx = ExportContext {
            app_data_dir: std::env::temp_dir(),
        };
        let out = std::env::temp_dir().join("clip19933027884-导出示例.docx");
        DocxExporter
            .export(&page, &blocks, &out, &ctx)
            .await
            .expect("docx 生成失败");
        assert!(out.exists());
        // 供本地人工校验用：能写就复制一份到工作区，CI 上写不进去也无所谓
        let _ = std::fs::copy(&out, "/workspace/clip19933027884-导出示例.docx");
    }
}
