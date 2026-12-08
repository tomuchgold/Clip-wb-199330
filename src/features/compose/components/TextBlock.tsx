import { useEffect, useRef, useState } from "react";
import AiMenu from "../../ai/AiMenu";
import { isTsvTable, markdownToHtml } from "../markdown";
import { useComposeStore } from "../store";
import TsvTableEditor from "./TsvTableEditor";

/** 常用色板：够用且不依赖系统取色器（Tauri WebView 未必实现） */
const COLORS = [
  "#0f172a", "#475569", "#e11d48", "#ea580c", "#ca8a04",
  "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777",
];
const SIZES = ["12", "14", "16", "18", "20", "24", "28", "32", "40"];
const FONTS = [
  { label: "默认字体", value: "" },
  { label: "宋体", value: "宋体" },
  { label: "黑体", value: "黑体" },
  { label: "楷体", value: "楷体" },
  { label: "微软雅黑", value: "Microsoft YaHei" },
  { label: "Arial", value: "Arial" },
  { label: "Georgia", value: "Georgia" },
  { label: "等宽", value: "Consolas" },
];

type StylePatch = { size?: string; color?: string; font?: string };

/**
 * 文字块：点开写源码，失焦即刻按 Markdown 渲染。
 * 编辑态顶部有格式工具条：选中文字后套粗体/斜体/下划线/删除线/高亮/字号/颜色/字体。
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
  forceSource?: boolean;
  collapsed?: boolean;
  onExpand?: () => void;
}) {
  const [value, setValue] = useState(text ?? "");
  const [editing, setEditing] = useState(false);
  const [sel, setSel] = useState<{ s: number; e: number }>({ s: 0, e: 0 });
  const [menu, setMenu] = useState<null | "size" | "color" | "font">(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [style, setStyle] = useState<StylePatch>({ size: "16", color: "#0f172a", font: "" });
  /** TSV 表格块：默认显示真表格，点「源码」才回到文本编辑 */
  const [tableSource, setTableSource] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingEditId = useComposeStore((s) => s.pendingEditId);
  const requestEdit = useComposeStore((s) => s.requestEdit);

  useEffect(() => {
    if (pendingEditId === blockId) {
      setEditing(true);
      requestEdit(null);
    }
  }, [pendingEditId, blockId, requestEdit]);

  useEffect(() => {
    setValue(text ?? "");
  }, [text]);

  useEffect(() => {
    if (!editing || forceSource) return;
    if (!value.trim()) setValue("");
    // 等 DOM 用清空后的值重渲染完再聚焦，否则光标停在空格后面
    const raf = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, forceSource]);

  const syncSel = () => {
    const el = ref.current;
    if (el) setSel({ s: el.selectionStart, e: el.selectionEnd });
  };

  /** 套标记：有选区包选区，没选区插占位文字并选中，方便直接打字 */
  const wrap = (before: string, after: string, placeholder: string, chosen?: string) => {
    const el = ref.current;
    if (!el) return;
    const { s, e } = sel;
    const current = value;
    const selected = chosen ?? (s !== e ? current.slice(s, e) : placeholder);
    const next = current.slice(0, s) + before + selected + after + current.slice(e);
    setValue(next);
    setMenu(null);
    requestAnimationFrame(() => {
      const target = ref.current;
      if (!target) return;
      target.focus();
      const from = s + before.length;
      target.setSelectionRange(from, from + selected.length);
      setSel({ s: from, e: from + selected.length });
    });
  };

  /** 样式段合并：同一段文字反复改字号/颜色/字体时合成一个 {…}…{/}，不产生嵌套 */
  const applyStyle = (patch: StylePatch) => {
    const el = ref.current;
    if (!el) return;
    const { s, e } = sel;
    let selected = value.slice(s, e);
    if (!selected) {
      selected = "样式文字";
    }
    const merged: Record<string, string> = {};
    const m = selected.match(/^\{([^{}]*)\}([\s\S]*)\{\/\}$/);
    if (m) {
      selected = m[2];
      for (const part of m[1].split(";")) {
        const [k, v] = part.split(":");
        if (k && v) merged[k.trim()] = v.trim();
      }
    }
    const nextStyle = { ...style, ...patch };
    setStyle(nextStyle);
    if (nextStyle.size) merged.size = nextStyle.size;
    if (nextStyle.color) merged.color = nextStyle.color;
    if (nextStyle.font) merged.font = nextStyle.font;
    const spec = Object.entries(merged).map(([k, v]) => `${k}:${v}`).join(";");
    wrap(`{${spec}}`, "{/}", "样式文字", selected);
  };

  const insertTable = () => {
    const el = ref.current;
    if (!el) return;
    const { s } = sel;
    const before = s > 0 && value[s - 1] !== "\n" ? "\n" : "";
    // TSV 模板：插入后回到渲染态就是可点格子的真表格
    const template = `${before}\t列 1\t列 2\t列 3\n行 1\t\t\t\n行 2\t\t\t`;
    const next = value.slice(0, s) + template + value.slice(s);
    setValue(next);
    setMenu(null);
    requestAnimationFrame(() => {
      const target = ref.current;
      if (!target) return;
      const caret = s + template.length;
      target.focus();
      target.setSelectionRange(caret, caret);
      setSel({ s: caret, e: caret });
    });
  };

  /** 把 AI 结果写回文本：replace 替换选区，insert 插到选区末尾 */
  const applyAi = (aiText: string, mode: "replace" | "insert") => {
    const { s, e } = sel;
    const next = mode === "replace"
      ? value.slice(0, s) + aiText + value.slice(e)
      : value.slice(0, e) + aiText + value.slice(e);
    setValue(next);
    setAiOpen(false);
    requestAnimationFrame(() => {
      const target = ref.current;
      if (!target) return;
      target.focus();
      const caret = mode === "replace" ? s + aiText.length : e + aiText.length;
      target.setSelectionRange(caret, caret);
      setSel({ s: caret, e: caret });
    });
  };

  const commit = () => {
    const prev = text ?? "";
    setTableSource(false);
    if (value !== prev && value.trim()) {
      onCommit(value);
    } else if (value !== prev) {
      setValue(prev);
      if (!prev.trim()) onDeleteEmpty?.();
    }
  };

  if (!editing && !forceSource) {
    // TSV 表格：点格子直接编辑，不再是记语法的 Markdown 管道表格
    if (isTsvTable(value) && !tableSource) {
      return (
        <TsvTableEditor
          text={value}
          onCommit={(next) => {
            setValue(next);
            onCommit(next);
          }}
          onEditSource={() => {
            setTableSource(true);
            setEditing(true);
          }}
        />
      );
    }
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

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const toolBtn =
    "min-w-7 rounded px-1.5 py-1 text-xs transition hover:bg-[var(--hover)] hover:text-[var(--head)]";

  return (
    <>
    <div className="rounded-md border border-[var(--accent)] bg-[var(--input)] ring-2 ring-[var(--ring)]">
      {/* 格式工具条：点按钮不抢 textarea 焦点，选区保持 */}
      <div
        className="flex flex-wrap items-center gap-0.5 border-b border-[var(--line)] px-1.5 py-1 text-[var(--muted)]"
        onMouseDown={keepFocus}
      >
        <button className={`${toolBtn} font-bold`} title="粗体 **" onClick={() => wrap("**", "**", "粗体")}>B</button>
        <button className={`${toolBtn} italic`} title="斜体 *" onClick={() => wrap("*", "*", "斜体")}>I</button>
        <button className={`${toolBtn} underline`} title="下划线 __" onClick={() => wrap("__", "__", "下划线")}>U</button>
        <button className={`${toolBtn} line-through`} title="删除线 ~~" onClick={() => wrap("~~", "~~", "删除线")}>S</button>
        <button className={`${toolBtn} bg-amber-200 text-[#0f172a]`} title="高亮 ==" onClick={() => wrap("==", "==", "高亮")}>▨</button>
        <span className="mx-1 h-3.5 w-px bg-[var(--line)]" />

        <div className="relative">
          <button
            className={`${toolBtn} ${menu === "size" ? "bg-[var(--active)] text-[var(--head)]" : ""}`}
            title="字号"
            onClick={() => setMenu(menu === "size" ? null : "size")}
          >
            {style.size ?? "16"}px ▾
          </button>
          {menu === "size" && (
            <div className="absolute left-0 top-full z-40 mt-1 grid w-28 grid-cols-3 gap-0.5 rounded-md border border-[var(--line)] bg-[var(--panel)] p-1.5 shadow-xl">
              {SIZES.map((size) => (
                <button
                  key={size}
                  className={`rounded px-1 py-0.5 text-[11px] hover:bg-[var(--hover)] ${
                    style.size === size ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""
                  }`}
                  onClick={() => applyStyle({ size })}
                >
                  {size}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative">
          <button
            className={`${toolBtn} flex items-center gap-1`}
            title="文字颜色"
            onClick={() => setMenu(menu === "color" ? null : "color")}
          >
            <span className="inline-block h-3 w-3 rounded-sm border border-[var(--line)]" style={{ background: style.color }} />
            颜色 ▾
          </button>
          {menu === "color" && (
            <div className="absolute left-0 top-full z-40 mt-1 grid w-36 grid-cols-5 gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] p-2 shadow-xl">
              {COLORS.map((color) => (
                <button
                  key={color}
                  className="h-5 w-5 rounded border-2 border-transparent hover:scale-110"
                  style={{ background: color, borderColor: style.color === color ? "var(--accent)" : "transparent" }}
                  title={color}
                  onClick={() => applyStyle({ color })}
                />
              ))}
            </div>
          )}
        </div>

        <div className="relative">
          <button
            className={`${toolBtn} ${menu === "font" ? "bg-[var(--active)] text-[var(--head)]" : ""}`}
            title="字体"
            onClick={() => setMenu(menu === "font" ? null : "font")}
          >
            字体 ▾
          </button>
          {menu === "font" && (
            <div className="absolute left-0 top-full z-40 mt-1 w-36 rounded-md border border-[var(--line)] bg-[var(--panel)] p-1 shadow-xl">
              {FONTS.map((font) => (
                <button
                  key={font.value}
                  className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-[var(--hover)]"
                  style={{ fontFamily: font.value || undefined }}
                  onClick={() => applyStyle({ font: font.value })}
                >
                  {font.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <span className="mx-1 h-3.5 w-px bg-[var(--line)]" />
        <button className={toolBtn} title="在当前位置插入表格" onClick={insertTable}>▦ 表格</button>
        <button
          className={`${toolBtn} text-[var(--accent)]`}
          title="用 AI 润色 / 翻译 / 提炼选区文字"
          onClick={() => setAiOpen(true)}
        >
          ✦ AI
        </button>
        <span className="ml-auto text-[10px] text-[var(--dim)]">选中文字后点按钮套样式</span>
      </div>

      <textarea
        ref={ref}
        data-block-id={blockId}
        value={value}
        autoFocus={false}
        onChange={(e) => setValue(e.target.value)}
        onSelect={syncSel}
        onMouseUp={syncSel}
        onKeyUp={syncSel}
        onBlur={() => {
          setMenu(null);
          setEditing(false);
          commit();
        }}
        onFocus={() => setEditing(true)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            commit();
            setEditing(false);
            onNewBlock?.();
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setEditing(false);
            commit();
            return;
          }
          if ((e.key === "Backspace" || e.key === "Delete") && !value.trim()) {
            e.preventDefault();
            onDeleteEmpty?.();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            onMoveFocus?.(e.key === "ArrowUp" ? -1 : 1);
          }
        }}
        rows={Math.max(3, Math.min(20, value.split("\n").length))}
        className="w-full resize-y bg-transparent p-2 font-mono text-[14px] leading-7 text-[var(--text)] outline-none"
        placeholder={"# 标题\n- 列表\n> 引用\n**粗体**"}
      />
    </div>
    {aiOpen && (
      <AiMenu
        selection={value.slice(sel.s, sel.e) || value}
        onClose={() => setAiOpen(false)}
        onApply={applyAi}
      />
    )}
    </>
  );
}
