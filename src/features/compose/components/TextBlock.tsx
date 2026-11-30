import { useEffect, useRef, useState } from "react";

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
      className="w-full resize-y rounded-md border border-transparent bg-transparent p-2 text-base leading-7 text-slate-800 outline-none focus:border-sky-300 focus:bg-white"
      placeholder="输入内容，Ctrl+Enter 新块，Ctrl+↑↓ 切换…"
    />
  );
}
