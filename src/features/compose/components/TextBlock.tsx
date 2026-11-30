import { useEffect, useRef, useState } from "react";

/// 根据首行 Markdown 标记推导编辑器内的视觉样式
function previewClass(text: string): string {
  const first = (text.split("\n")[0] ?? "").trimStart();
  if (first.startsWith("### ")) return "text-lg font-semibold text-[var(--head)]";
  if (first.startsWith("## ")) return "text-xl font-semibold text-[var(--head)]";
  if (first.startsWith("# ")) return "text-2xl font-bold text-[var(--head)]";
  if (first.startsWith("- ") || first === "-") return "pl-4 list-disc text-[var(--text)]";
  if (first.startsWith("> "))
    return "border-l-4 border-[var(--line)] pl-3 text-[var(--muted)] italic";
  if (first.startsWith("```"))
    return "font-mono text-sm bg-[var(--code-bg)] text-[var(--code-text)]";
  return "text-[15px] leading-7 text-[var(--text)]";
}

export default function TextBlock({
  text,
  blockId,
  onCommit,
  onNewBlock,
  onMoveFocus,
  onDeleteEmpty,
  onPaste,
}: {
  text: string | null;
  blockId: number;
  onCommit: (value: string) => void;
  onNewBlock?: () => void;
  onMoveFocus?: (dir: -1 | 1) => void;
  onDeleteEmpty?: () => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
}) {
  const [value, setValue] = useState(text ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setValue(text ?? "");
  }, [text]);

  const commit = () => {
    if (value !== text && value.trim()) onCommit(value);
    else if (value !== text) setValue(text ?? "");
  };

  return (
    <textarea
      ref={ref}
      data-block-id={blockId}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onPaste={onPaste}
      onKeyDown={(e) => {
        // Ctrl+Enter：在当前块后插一个新块
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          commit();
          onNewBlock?.();
          return;
        }
        // 空块按 Backspace/Delete：删除当前块
        if ((e.key === "Backspace" || e.key === "Delete") && !value.trim()) {
          e.preventDefault();
          onDeleteEmpty?.();
          return;
        }
        // Ctrl+↑ / Ctrl+↓：在块间移动焦点
        if ((e.ctrlKey || e.metaKey) && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          onMoveFocus?.(e.key === "ArrowUp" ? -1 : 1);
        }
      }}
      rows={Math.max(2, Math.min(16, value.split("\n").length))}
      className={`w-full resize-y rounded-md border border-transparent bg-transparent p-2 outline-none transition placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:bg-[var(--input)] focus:ring-2 focus:ring-[var(--ring)] ${previewClass(value)}`}
      placeholder="# 标题 · - 列表 · > 引用 · ``` 代码 · Ctrl+Enter 新块"
    />
  );
}
