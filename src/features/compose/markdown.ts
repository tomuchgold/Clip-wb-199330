/**
 * 轻量 Markdown → HTML。前端预览与后端导出（bridge/export/html.rs）规则保持一致。
 *
 * 行内：粗体 **、斜体 *、下划线 __、删除线 ~~、高亮 ==、行内代码 `、链接 []
 * 样式：{size:24;color:#e11d48;font:楷体;bg:#fff;ls:1;lh:1.8}文字{/}（选区工具条生成）
 * 块级：#/##/### 标题、- 列表、> 引用、``` 代码块、| 表格 |、TSV 表格
 * 块指令（写在块首，独占一行）：@bg <data-url> 背景图、@align left|center|right 对齐
 *
 * markdownToHtmlMapped 会在每个可见文本片段上输出 data-o（源码偏移），
 * 供编辑态点击时把光标精确定位到用户点中的字符，而不是固定跳到末尾。
 */
import { convertFileSrc } from "@tauri-apps/api/core";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STYLE_KEYS = ["size", "color", "font", "bg", "b", "i", "s", "u", "ls", "lh", "radius", "pad"] as const;

/**
 * 把一组样式属性叠加到选区文本上（幂等，不嵌套）。
 * 从选区里解析已有的 {…}…{/} 外壳与属性，只覆盖本次 patch 里的键；
 * patch 值为 null / 空串表示删除该键。返回可直接写回的源码片段。
 */
export function mergeStyleIntoSelection(
  selection: string,
  patch: Record<string, string | null | undefined>,
): string {
  let inner = selection || "样式文字";
  const merged: Record<string, string> = {};
  const m = inner.match(/^\{([^{}]*)\}([\s\S]*)\{\/\}$/);
  if (m) {
    inner = m[2];
    for (const part of m[1].split(";")) {
      const idx = part.indexOf(":");
      if (idx < 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) merged[k] = v;
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") delete merged[k];
    else merged[k] = String(v);
  }
  const spec = Object.entries(merged)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
  return `{${spec}}${inner}{/}`;
}

/** 解析样式段，非法值一律丢弃，避免样式注入 */
function parseStyleSpec(spec: string): { css: string; ok: boolean } {
  const parts = spec
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return { css: "", ok: false };
  const css: string[] = [];
  let recognized = 0;
  for (const part of parts) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!(STYLE_KEYS as readonly string[]).includes(key)) continue;
    recognized += 1;
    if (key === "size") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 8 && n <= 96) css.push(`font-size:${n}px`);
    } else if (key === "color" || key === "bg") {
      if (/^#[0-9a-fA-F]{3,8}$/.test(value)) {
        css.push(key === "bg" ? `background-color:${value}` : `color:${value}`);
        if (key === "bg") css.push("border-radius:4px;padding:0 3px");
      }
    } else if (key === "font") {
      const safe = value.replace(/[{}<>;]/g, "").slice(0, 60);
      if (safe) css.push(`font-family:'${safe}'`);
    } else if (key === "b") {
      css.push("font-weight:700");
    } else if (key === "i") {
      css.push("font-style:italic");
    } else if (key === "s") {
      css.push("text-decoration:line-through");
    } else if (key === "u") {
      css.push("text-decoration:underline");
    } else if (key === "ls" || key === "lh" || key === "radius" || key === "pad") {
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      if (key === "ls" && n >= -2 && n <= 20) css.push(`letter-spacing:${n}px`);
      if (key === "lh" && n >= 1 && n <= 3) css.push(`line-height:${n}`);
      if (key === "radius" && n >= 0 && n <= 40) css.push(`border-radius:${n}px`);
      if (key === "pad" && n >= 0 && n <= 40) css.push(`padding:${n}px`);
    }
  }
  return { css: css.join(";"), ok: recognized > 0 && css.length > 0 };
}

/** 原行内规则（用于 TSV 单元格等非交互场景）。 */
function inline(s: string): string {
  let out = escapeHtml(s);

  const codes: string[] = [];
  out = out.replace(/`([^`\n]+)`/g, (_all, code: string) => {
    codes.push(`<code class="md-code">${code}</code>`);
    return `\u0000C${codes.length - 1}\u0000`;
  });

  out = out.replace(/\{([^{}]*)\}([\s\S]*?)\{\/\}/g, (all, spec: string, body: string) => {
    const { css, ok } = parseStyleSpec(spec);
    return ok ? `<span style="${css}">${body}</span>` : all;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  out = out.replace(/__([^_]+)__/g, "<u>$1</u>");
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  out = out.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
  );

  out = out.replace(/\u0000C(\d+)\u0000/g, (_all, i: string) => codes[Number(i)] ?? "");
  return out;
}

/**
 * 带源码偏移的扫描版行内渲染。每个可见文本片段输出 <span data-o="绝对偏移">，
 * DOM 文本节点经实体解码后长度与源码一致，因此点击 offset 可直接相加得到源码位置。
 */
function inlineMapped(s: string, base: number): string {
  let out = "";
  let i = 0;
  const MARKERS = ["`", "{", "**", "__", "~~", "==", "*", "["];

  const plain = (from: number, to: number) => {
    if (to <= from) return;
    out += `<span data-o="${base + from}">${escapeHtml(s.slice(from, to))}</span>`;
  };

  while (i < s.length) {
    const rest = s.slice(i);

    if (rest[0] === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i + 1 && !s.slice(i + 1, end).includes("\n")) {
        out += `<code class="md-code" data-o="${base + i + 1}">${escapeHtml(s.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }

    if (rest[0] === "{") {
      const specEnd = s.indexOf("}", i + 1);
      if (specEnd > i) {
        const close = s.indexOf("{/}", specEnd + 1);
        if (close > specEnd) {
          const { css, ok } = parseStyleSpec(s.slice(i + 1, specEnd));
          const inner = inlineMapped(s.slice(specEnd + 1, close), base + specEnd + 1);
          out += ok
            ? `<span style="${css}" data-o="${base + specEnd + 1}">${inner}</span>`
            : `<span data-o="${base + i}">${escapeHtml(s.slice(i, close + 3))}</span>`;
          i = close + 3;
          continue;
        }
      }
    }

    const pairs: Array<[string, string]> = [
      ["**", "strong"],
      ["__", "u"],
      ["~~", "s"],
      ["==", "mark"],
    ];
    let matched = false;
    for (const [mk, tag] of pairs) {
      if (rest.startsWith(mk)) {
        const end = s.indexOf(mk, i + mk.length);
        if (end > i + mk.length) {
          const inner = inlineMapped(s.slice(i + mk.length, end), base + i + mk.length);
          out += `<${tag} data-o="${base + i + mk.length}">${inner}</${tag}>`;
          i = end + mk.length;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;

    if (rest[0] === "*") {
      const end = s.indexOf("*", i + 1);
      if (end > i + 1 && !s.slice(i + 1, end).includes("\n")) {
        out += `<em data-o="${base + i + 1}">${inlineMapped(s.slice(i + 1, end), base + i + 1)}</em>`;
        i = end + 1;
        continue;
      }
    }

    if (rest[0] === "[") {
      const rb = s.indexOf("]", i + 1);
      if (rb > i) {
        const m = /^\((https?:[^)\s]+)\)/.exec(s.slice(rb + 1));
        if (m) {
          out += `<a href="${m[1]}" target="_blank" rel="noreferrer" data-o="${base + i + 1}">${escapeHtml(s.slice(i + 1, rb))}</a>`;
          i = rb + 1 + m[0].length;
          continue;
        }
      }
    }

    let j = i + 1;
    while (j < s.length) {
      const sub = s.slice(j);
      if (MARKERS.some((mk) => sub.startsWith(mk))) break;
      j += 1;
    }
    plain(i, j);
    i = j;
  }
  return out;
}

function isTableSep(line: string): boolean {
  const cells = line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/** TSV 表格：制表符分列、换行分行。 */
export function isTsvTable(text: string | null | undefined): boolean {
  if (!text) return false;
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return false;
  return lines.filter((l) => l.includes("\t")).length >= 2;
}

export function parseTsv(text: string): string[][] {
  return (text ?? "").split("\n").map((line) => line.split("\t"));
}

export function stringifyTsv(rows: string[][]): string {
  return rows.map((row) => row.join("\t")).join("\n");
}

export function tsvTableToHtml(text: string): string {
  const rows = parseTsv(text);
  if (!rows.length) return "";
  const head = rows[0];
  const body = rows.slice(1);
  return `<table class="md-table tsv-table"><thead><tr>${head
    .map((c) => `<th>${inline(c)}</th>`)
    .join("")}</tr></thead><tbody>${body
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

type SrcLine = { text: string; start: number };

function splitLines(src: string): SrcLine[] {
  const out: SrcLine[] = [];
  let pos = 0;
  for (const text of src.split("\n")) {
    out.push({ text, start: pos });
    pos += text.length + 1;
  }
  return out;
}

// @bg 的值支持：#色值 / linear-gradient(...) / asset:相对路径 / data:image / http(s)://
const BG_LINE = /^@bg\s+(.+?)\s*$/;
const ALIGN_LINE = /^@align\s+(left|center|right|justify)\s*$/;

/** 把 @bg 的值转成 CSS 背景声明（前端预览用；导出端 Rust 有同构实现）。 */
function bgValueToCss(bg: string): string {
  const v = bg.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(v)) {
    return `background-color:${v}`;
  }
  if (/^(linear|radial|conic)-gradient\(/i.test(v)) {
    return `background-image:${v}`;
  }
  if (v.startsWith("asset:")) {
    const rel = v.slice(6);
    // convertFileSrc 把应用数据目录下的文件路径转成 WebView 可加载的 asset URL。
    // CSS url 必须用单引号：这里生成的值要塞进 style="..." 属性，双引号会提前截断属性，
    // 这正是“背景图设置了但编辑器预览/导出 HTML 都不显示”的根因。
    const src = convertFileSrc(rel).replace(/["']/g, "");
    return `background-image:url('${src}');background-size:cover;background-position:center;background-repeat:no-repeat`;
  }
  if (/^data:image\//i.test(v) || /^https?:\/\//i.test(v)) {
    const safe = v.replace(/["']/g, "");
    return `background-image:url('${safe}');background-size:cover;background-position:center;background-repeat:no-repeat`;
  }
  return "";
}

/** 提取块首指令行，返回容器样式与剩余行。 */
export function extractBlockDirectives(
  src: string,
): { style: string; bg: string | null; align: string | null; lines: SrcLine[] } {
  const all = splitLines(src);
  let idx = 0;
  let bg: string | null = null;
  let align: string | null = null;
  while (idx < all.length) {
    const t = all[idx].text.trim();
    const b = BG_LINE.exec(t);
    if (b) {
      const url = b[1].trim();
      if (
        /^#[0-9a-fA-F]{3,8}$/.test(url) ||
        /^(linear|radial|conic)-gradient\(/i.test(url) ||
        url.startsWith("asset:") ||
        /^data:image\//i.test(url) ||
        /^https?:\/\//i.test(url)
      ) {
        bg = url;
      }
      idx += 1;
      continue;
    }
    const a = ALIGN_LINE.exec(t);
    if (a) {
      align = a[1];
      idx += 1;
      continue;
    }
    break;
  }
  const styleParts: string[] = [];
  if (bg) {
    const css = bgValueToCss(bg);
    if (css) styleParts.push(css);
  }
  if (align) styleParts.push(`text-align:${align}`);
  return { style: styleParts.join(";"), bg, align, lines: all.slice(idx) };
}

/** 更新块首指令（供工具条写入/清除），保留其余内容。 */
export function setBlockDirective(src: string, key: "bg" | "align", value: string | null): string {
  const all = splitLines(src);
  let idx = 0;
  const kept: string[] = [];
  while (idx < all.length) {
    const t = all[idx].text.trim();
    if (BG_LINE.test(t) || ALIGN_LINE.test(t)) {
      const isTarget = key === "bg" ? BG_LINE.test(t) : ALIGN_LINE.test(t);
      if (!isTarget) kept.push(all[idx].text);
      idx += 1;
      continue;
    }
    break;
  }
  if (value) kept.unshift(key === "bg" ? `@bg ${value}` : `@align ${value}`);
  while (idx < all.length) {
    kept.push(all[idx].text);
    idx += 1;
  }
  return kept.join("\n");
}

function renderLines(lines: SrcLine[], inlineFn: (s: string, base: number) => string): string {
  const out: string[] = [];
  let i = 0;
  const lead = (line: SrcLine) => line.text.length - line.text.trimStart().length;

  while (i < lines.length) {
    const { text: line, start } = lines[i];
    const t = line.trim();

    if (t.startsWith("```")) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].text.trim().startsWith("```")) {
        code.push(lines[i].text);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    if (
      t.startsWith("|") &&
      i + 1 < lines.length &&
      lines[i + 1].text.trim().startsWith("|") &&
      isTableSep(lines[i + 1].text)
    ) {
      const head = tableCells(t);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].text.trim().startsWith("|")) {
        rows.push(tableCells(lines[i].text));
        i += 1;
      }
      out.push(
        `<table class="md-table"><thead><tr>${head
          .map((c) => `<th>${inlineFn(c, start)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inlineFn(c, start)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }

    if (t.startsWith("### ")) {
      out.push(`<h3>${inlineFn(t.slice(4), start + lead(lines[i]) + 4)}</h3>`);
    } else if (t.startsWith("## ")) {
      out.push(`<h2>${inlineFn(t.slice(3), start + lead(lines[i]) + 3)}</h2>`);
    } else if (t.startsWith("# ")) {
      out.push(`<h2>${inlineFn(t.slice(2), start + lead(lines[i]) + 2)}</h2>`);
    } else if (t.startsWith("> ")) {
      out.push(`<blockquote>${inlineFn(t.slice(2), start + lead(lines[i]) + 2)}</blockquote>`);
    } else if (t === "-" || t.startsWith("- ")) {
      const items: Array<{ text: string; base: number }> = [];
      while (i < lines.length) {
        const tt = lines[i].text.trim();
        if (tt === "-" || tt.startsWith("- ")) {
          const cut = tt === "-" ? 1 : 2;
          items.push({ text: tt.slice(cut), base: lines[i].start + lead(lines[i]) + cut });
          i += 1;
        } else break;
      }
      out.push(`<ul>${items.map((x) => `<li>${inlineFn(x.text, x.base)}</li>`).join("")}</ul>`);
      continue;
    } else if (t !== "") {
      out.push(`<p>${inlineFn(line, start)}</p>`);
    }
    i += 1;
  }
  return out.join("\n");
}

export function markdownToHtml(text: string): string {
  const src = text ?? "";
  if (!src.trim()) return "";
  if (isTsvTable(src)) return tsvTableToHtml(src);
  const { style, lines } = extractBlockDirectives(src);
  const body = renderLines(lines, (s) => inline(s));
  // 非映射版本不需要 data-o，但保留 wrapper 以应用块指令
  return wrapBlock(body, style);
}

function wrapBlock(body: string, style: string): string {
  return style ? `<div class="md-block" style="${style}">${body}</div>` : body;
}

/** 带源码偏移的预览渲染：TextBlock 编辑态点击定位依赖它。 */
export function markdownToHtmlMapped(text: string): string {
  const src = text ?? "";
  if (!src.trim()) return "";
  if (isTsvTable(src)) return tsvTableToHtml(src);
  const { style, lines } = extractBlockDirectives(src);
  const body = renderLines(lines, inlineMapped);
  return wrapBlock(body, style);
}

/** 单行预览用的纯文本（保留 Markdown 符号，只去掉行内标记） */
export function plainInline(text: string): string {
  return (text ?? "").replace(/\*\*/g, "").replace(/`/g, "");
}
