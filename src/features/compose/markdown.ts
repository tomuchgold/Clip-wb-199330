/**
 * 轻量 Markdown → HTML，规则与后端导出器（bridge/export/html.rs）保持一致：
 * #/##/### 标题、- 列表、> 引用、``` 代码块、**粗体**、`行内代码`、[文字](链接)。
 * 先转义再拼标签，避免块内容里的尖括号破坏结构。
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 行内规则：粗体 / 行内代码 / 链接 */
function inline(s: string): string {
  let out = escapeHtml(s);
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
  );
  return out;
}

export function markdownToHtml(text: string): string {
  const src = text ?? "";
  if (!src.trim()) return "";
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
