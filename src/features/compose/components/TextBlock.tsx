import { useEffect, useRef, useState } from "react";
import { markdownToHtml } from "../markdown";
import { useComposeStore } from "../store";

/**
 * 文字块：点开写源码，失焦即刻按 Markdown 渲染。
 * 这就是「天然支持 Markdown」——写 `## 标题` 一离开就变标题，
 * 不用记按钮，也不用切模式。
 */
export default function TextBlock({
  text,
  blockId,
  onCommit,
  onNewBlock,
  onMoveFocus,
  onDeleteEmpty,
  forceSource = false,
  collapsed = false,
  onExpand,
}: {
  text: string | null;
  blockId: number;
  onCommit: (value: string) => void;
  onNewBlock?: () => void;
  onMoveFocus?: (dir: -1 | 1) => void;
  onDeleteEmpty?: () => void;
  /** 顶栏「源码」按钮打开时，始终显示编辑框 */
  forceSource?: boolean;
  /** 折叠：只露 5 行，超出部分渐隐 */
  collapsed?: boolean;
  onExpand?: () => void;
}) {
  const [value, setValue] = useState(text ?? "");
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingEditId = useComposeStore((s) => s.pendingEditId);
  const requestEdit = useComposeStore((s) => s.requestEdit);

  // 新建块：挂载后立刻进入编辑态
  useEffect(() => {
    if (pendingEditId === blockId) {
      setEditing(true);
      requestEdit(null);
    }
  }, [pendingEditId, blockId, requestEdit]);

  useEffect(() => {
    setValue(text ?? "");
  }, [text]);

  // 进入编辑态：自动聚焦，光标放到末尾；占位空格自动清掉
  useEffect(() => {
    if (!editing || forceSource) return;
    const el = ref.current;
    if (!el) return;
    if (!value.trim()) setValue("");
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, forceSource]);

  const commit = () => {
    const prev = text ?? "";
    if (value !== prev && value.trim()) {
      onCommit(value);
    } else if (value !== prev) {
      setValue(prev);
      if (!prev.trim()) onDeleteEmpty?.();
    }
  };

  if (!editing && !forceSource) {
    const empty = !value.trim();
    return (
      <div className="relative">
        <div
          onClick={() => {
            if (collapsed) {
              onExpand?.();
              return;
            }
            setEditing(true);
          }}
          title={collapsed ? "点一下展开" : "点一下编辑，Markdown 即时渲染"}
          className={`cursor-text rounded-md border border-transparent px-2 py-2 transition hover:border-[var(--line)] hover:bg-[var(--panel2)] ${
            empty
              ? "text-sm text-[var(--dim)]"
              : "md-preview text-[15px] leading-8 text-[var(--text)]"
          } ${collapsed ? "max-h-44 overflow-hidden" : ""}`}
        >
          {empty ? (
            <span>点这里开始写 · 支持 # 标题 / - 列表 / &gt; 引用 / **粗体**</span>
          ) : (
            <div dangerouslySetInnerHTML={{ __html: markdownToHtml(value) }} />
          )}
        </div>
        {collapsed && !empty && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-14 items-end justify-center bg-gradient-to-t from-[var(--panel)] via-[var(--panel)] to-transparent pb-1">
            <span className="rounded-full border border-[var(--line)] bg-[var(--panel)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
              已折叠 · 5 行
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <textarea
      ref={ref}
      data-block-id={blockId}
      value={value}
      autoFocus={false}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        setEditing(false);
        commit();
      }}
      onFocus={() => setEditing(true)}
      onKeyDown={(e) => {
        // Ctrl+Enter：在当前块后插一个新块
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          commit();
          setEditing(false);
          onNewBlock?.();
          return;
        }
        // Esc：退出编辑，回到渲染态
        if (e.key === "Escape") {
          e.preventDefault();
          setEditing(false);
          commit();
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
      rows={Math.max(3, Math.min(20, value.split("\n").length))}
      className="w-full resize-y rounded-md border border-[var(--accent)] bg-[var(--input)] p-2 font-mono text-[14px] leading-7 text-[var(--text)] outline-none ring-2 ring-[var(--ring)]"
      placeholder={"# 标题\n- 列表\n> 引用\n**粗体**"}
    />
  );
}
