/**
 * 轻量 Markdown → HTML。前端预览与后端导出（bridge/export/html.rs）规则保持一致。
 *
 * 行内：粗体 **、斜体 *、下划线 __、删除线 ~~、高亮 ==、行内代码 `、链接 []
 * 样式：{size:24;color:#e11d48;font:楷体}文字{/}（选区工具栏生成，可嵌套其他行内标记）
 * 块级：#/##/### 标题、- 列表、> 引用、``` 代码块、| 表格 |
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STYLE_KEYS = ["size", "color", "font"] as const;

/** 解析 {size:..;color:..;font:..}，非法值一律丢弃，避免样式注入 */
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
    } else if (key === "color") {
      if (/^#[0-9a-fA-F]{3,8}$/.test(value)) css.push(`color:${value}`);
    } else if (key === "font") {
      // 已在 escapeHtml 中转义过引号，这里只留安全的字体名字符
      const safe = value.replace(/[{}<>]/g, "").slice(0, 60);
      if (safe) css.push(`font-family:'${safe}'`);
    }
  }
  return { css: css.join(";"), ok: recognized > 0 && css.length > 0 };
}

/** 行内规则。输入为原始文本，先转义再做受控替换。 */
function inline(s: string): string {
  let out = escapeHtml(s);

  // 行内代码先占位，避免内部标记被后续规则处理
  const codes: string[] = [];
  out = out.replace(/`([^`\n]+)`/g, (_all, code: string) => {
    codes.push(`<code class="md-code">${code}</code>`);
    return `\u0000C${codes.length - 1}\u0000`;
  });

  // 自定义样式段：{size:24;color:#f00}文字{/}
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

  // 还原代码占位
  out = out.replace(/\u0000C(\d+)\u0000/g, (_all, i: string) => codes[Number(i)] ?? "");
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

/**
 * TSV 表格：制表符分列、换行分行。
 * 两行以上、且至少两行含制表符才认，避免把普通缩进文本误判成表格。
 * 这样从 Excel / WPS 直接粘贴，或点工具栏「表格」生成的模板，都是真表格。
 */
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

export function markdownToHtml(text: string): string {
  const src = text ?? "";
  if (!src.trim()) return "";
  // TSV 表格优先：整块内容就是表格，不再走逐行 Markdown 解析
  if (isTsvTable(src)) return tsvTableToHtml(src);
  const lines = src.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();

    if (t.startsWith("```")) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    // 表格：| a | b | / | --- | --- | / | 1 | 2 |
    if (
      t.startsWith("|") &&
      i + 1 < lines.length &&
      lines[i + 1].trim().startsWith("|") &&
      isTableSep(lines[i + 1])
    ) {
      const head = tableCells(t);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(tableCells(lines[i]));
        i += 1;
      }
      out.push(
        `<table class="md-table"><thead><tr>${head
          .map((c) => `<th>${inline(c)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }

    if (t.startsWith("### ")) {
      out.push(`<h3>${inline(t.slice(4))}</h3>`);
    } else if (t.startsWith("## ")) {
      out.push(`<h2>${inline(t.slice(3))}</h2>`);
    } else if (t.startsWith("# ")) {
      out.push(`<h2>${inline(t.slice(2))}</h2>`);
    } else if (t.startsWith("> ")) {
      out.push(`<blockquote>${inline(t.slice(2))}</blockquote>`);
    } else if (t === "-" || t.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length) {
        const tt = lines[i].trim();
        if (tt === "-" || tt.startsWith("- ")) {
          items.push(tt.replace(/^-\s?/, ""));
          i += 1;
        } else break;
      }
      out.push(`<ul>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`);
      continue;
    } else if (t !== "") {
      out.push(`<p>${inline(line)}</p>`);
    }
    i += 1;
  }
  return out.join("\n");
}

/** 单行预览用的纯文本（保留 Markdown 符号，只去掉行内标记） */
export function plainInline(text: string): string {
  return (text ?? "").replace(/\*\*/g, "").replace(/`/g, "");
}
