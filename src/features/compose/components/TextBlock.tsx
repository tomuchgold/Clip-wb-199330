import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import AiMenu from "../../ai/AiMenu";
import { bridgeApi } from "../../bridge/api";
import { useRawStore } from "../../workspace/store";
import {
  isTsvTable,
  markdownToHtmlMapped,
  mergeStyleIntoSelection,
  setBlockDirective,
} from "../markdown";
import { useComposeStore } from "../store";
import TsvTableEditor from "./TsvTableEditor";

/** 常用色板：够用且不依赖系统取色器（Tauri WebView 未必实现） */
const COLORS = [
  "#0f172a", "#475569", "#e11d48", "#ea580c", "#ca8a04",
  "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777",
];
const SIZES = ["12", "14", "16", "18", "20", "24", "28", "32", "40"];
const BACKGROUNDS = ["", "#fef08a", "#dcfce7", "#dbeafe", "#fce7f3", "#fef3c7", "#ede9fe", "#e2e8f0"];
const SPACINGS = ["0", "1", "2", "3", "5"];
const LINEHEIGHTS = ["1", "1.4", "1.8", "2.2", "2.8"];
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

/** 背景预设：纯色 + 渐变 */
const BG_SOLIDS = [
  "#ffffff", "#fef3c7", "#dcfce7", "#dbeafe", "#fce7f3", "#f3e8ff",
  "#f1f5f9", "#fef08a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#e9d5ff",
  "#1f2937", "#0f172a", "#7c2d12", "#1e3a8a", "#4c1d95", "#831843",
];
const BG_GRADIENTS = [
  "linear-gradient(135deg,#fef3c7,#fde68a)",
  "linear-gradient(135deg,#dcfce7,#bbf7d0)",
  "linear-gradient(135deg,#dbeafe,#bfdbfe)",
  "linear-gradient(135deg,#fce7f3,#fbcfe8)",
  "linear-gradient(135deg,#1e3a8a,#3b82f6)",
  "linear-gradient(135deg,#4c1d95,#a855f7)",
  "linear-gradient(135deg,#0f172a,#334155)",
  "radial-gradient(circle at 30% 30%,#fef08a,#f97316)",
];

type StylePatch = {
  size?: string | null;
  color?: string | null;
  font?: string | null;
  bg?: string | null;
  b?: string | null;
  i?: string | null;
  s?: string | null;
  u?: string | null;
  ls?: string | null;
  lh?: string | null;
  radius?: string | null;
  pad?: string | null;
};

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
  const [aiOpen, setAiOpen] = useState(false);
  const [menu, setMenu] = useState<null | "size" | "color" | "font" | "bg" | "ls" | "lh" | "align">(null);
  const [bgPicker, setBgPicker] = useState(false);
  /** 点击渲染位置时记下的源码偏移；进入编辑态后用它定位光标，null 则落到末尾 */
  const caretRef = useRef<number | null>(null);
  /** TSV 表格块：默认显示真表格，点「源码」才回到文本编辑 */
  const [tableSource, setTableSource] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingEditId = useComposeStore((s) => s.pendingEditId);
  const requestEdit = useComposeStore((s) => s.requestEdit);
  const rawItems = useRawStore((s) => s.items);
  const rawImages = rawItems.filter((i) => i.kind === "image" && i.imagePath);

  useEffect(() => {
    if (pendingEditId === blockId) {
      setBgPicker(false);
      setMenu(null);
      setAiOpen(false);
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
    // 等 DOM 用清空后的值重渲染完再聚焦。
    // caretRef 记录用户点中的源码位置；没有则保持旧的末尾行为（空块仍从 0 开始）。
    const raf = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const target = caretRef.current;
      const pos =
        target === null
          ? el.value.length
          : Math.max(0, Math.min(target, el.value.length));
      caretRef.current = null;
      el.setSelectionRange(pos, pos);
      setSel({ s: pos, e: pos });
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

  /** 从当前选区解析已有样式属性，用于工具条显示当前值（不累积、不串味） */
  const activeStyle = (): Record<string, string> => {
    const selected = value.slice(sel.s, sel.e);
    const m = selected.match(/^\{([^{}]*)\}([\s\S]*)\{\/\}$/);
    if (!m) return {};
    const out: Record<string, string> = {};
    for (const part of m[1].split(";")) {
      const idx = part.indexOf(":");
      if (idx < 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) out[k] = v;
    }
    return out;
  };
  const cur = activeStyle();

  /**
   * 样式段叠加：只改本次点击的属性，保留选区已有的其它属性。
   * - 从选区实时解析已有 {…}…{/}（不依赖全局累积状态，避免串味）；
   * - 同一段反复套用是幂等覆盖，不产生嵌套；
   * - patch 里值为 null 表示删除该键。
   */
  const applyStyle = (patch: StylePatch) => {
    const el = ref.current;
    if (!el) return;
    const { s, e } = sel;
    const selection = value.slice(s, e);
    const styled = mergeStyleIntoSelection(selection, patch);
    // styled 已是完整的 {…}…{/} 片段，直接替换选区
    wrap("", "", "样式文字", styled);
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

  /** 点击渲染态文字：由 data-o + DOM 内偏移换算出源码字符位置 */
  const startEditAt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (collapsed) {
      onExpand?.();
      return;
    }
    let pos: number | null = null;
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    try {
      let node: Node | null = null;
      let offset = 0;
      if (doc.caretRangeFromPoint) {
        const range = doc.caretRangeFromPoint(e.clientX, e.clientY);
        if (range) {
          node = range.startContainer;
          offset = range.startOffset;
        }
      } else if (doc.caretPositionFromPoint) {
        const p = doc.caretPositionFromPoint(e.clientX, e.clientY);
        if (p) {
          node = p.offsetNode;
          offset = p.offset;
        }
      }
      if (node) {
        const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
        const anchor = el?.closest<HTMLElement>("[data-o]");
        if (anchor) {
          const base = Number(anchor.dataset.o);
          if (Number.isFinite(base)) pos = base + offset;
        }
      }
    } catch {
      pos = null;
    }
    caretRef.current = pos;
    // 进入编辑态先清空所有浮层，避免上次的背景/菜单状态残留导致刚进来就弹窗。
    setBgPicker(false);
    setMenu(null);
    setAiOpen(false);
    setEditing(true);
  };

  /** 写入块级背景值（纯色 / 渐变 / asset:相对路径），value 里只存短串，避免大 base64 卡死 */
  const applyBackgroundValue = (bg: string | null) => {
    const next = setBlockDirective(value, "bg", bg);
    setValue(next);
    // 立即提交，避免点弹窗背景导致 textarea 失焦、editing 结束前夕值丢失。
    onCommit(next);
    setBgPicker(false);
  };

  /** 从本地文件或原料图片：先存成 asset 文件，再写 asset:相对路径 */
  const applyBackgroundImage = async (path: string | null) => {
    if (!path) {
      applyBackgroundValue(null);
      return;
    }
    try {
      const relative = await bridgeApi.storeBackground(path);
      applyBackgroundValue(`asset:${relative}`);
    } catch (e) {
      window.alert(`设置背景图失败：${String(e)}`);
    }
  };

  /** 从本地选择图片作为背景 */
  const pickBackgroundFile = async () => {
    try {
      const path = await openDialog({
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }],
      });
      if (typeof path === "string") await applyBackgroundImage(path);
    } catch (e) {
      window.alert(`选择图片失败：${String(e)}`);
    }
  };

  const setAlignment = (align: string | null) => {
    setValue(setBlockDirective(value, "align", align));
    setMenu(null);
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
          onClick={startEditAt}
          title={collapsed ? "点一下展开" : "点哪里从哪里开始写，Markdown 即时渲染"}
          className={`cursor-text rounded-md border border-transparent px-2 py-2 transition hover:border-[var(--line)] hover:bg-[var(--panel2)] ${
            empty
              ? "text-sm text-[var(--dim)]"
              : "md-preview text-[15px] leading-8 text-[var(--text)]"
          } ${collapsed ? "max-h-44 overflow-hidden" : ""}`}
        >
          {empty ? (
            <span>点这里开始写 · 支持 # 标题 / - 列表 / &gt; 引用 / **粗体**</span>
          ) : (
            <div dangerouslySetInnerHTML={{ __html: markdownToHtmlMapped(value) }} />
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
            {cur.size ?? "16"}px ▾
          </button>
          {menu === "size" && (
            <div className="absolute left-0 top-full z-40 mt-1 grid w-28 grid-cols-3 gap-0.5 rounded-md border border-[var(--line)] bg-[var(--panel)] p-1.5 shadow-xl">
              {SIZES.map((size) => (
                <button
                  key={size}
                  className={`rounded px-1 py-0.5 text-[11px] hover:bg-[var(--hover)] ${
                    cur.size === size ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""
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
            <span className="inline-block h-3 w-3 rounded-sm border border-[var(--line)]" style={{ background: cur.color ?? "#0f172a" }} />
            颜色 ▾
          </button>
          {menu === "color" && (
            <div className="absolute left-0 top-full z-40 mt-1 grid w-36 grid-cols-5 gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] p-2 shadow-xl">
              {COLORS.map((color) => (
                <button
                  key={color}
                  className="h-5 w-5 rounded border-2 border-transparent hover:scale-110"
                  style={{ background: color, borderColor: cur.color === color ? "var(--accent)" : "transparent" }}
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

        {/* 背景色 */}
        <div className="relative">
          <button
            className={`${toolBtn} flex items-center gap-1`}
            title="文字背景色"
            onClick={() => setMenu(menu === "bg" ? null : "bg")}
          >
            <span className="inline-block h-3 w-3 rounded-sm border border-[var(--line)]" style={{ background: cur.bg || "transparent" }} />
            底色 ▾
          </button>
          {menu === "bg" && (
            <div className="absolute left-0 top-full z-40 mt-1 grid w-36 grid-cols-4 gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] p-2 shadow-xl">
              {BACKGROUNDS.map((color) => (
                <button
                  key={color || "none"}
                  className="h-5 w-5 rounded border border-[var(--line)] hover:scale-110"
                  style={{ background: color || "repeating-linear-gradient(45deg,#fff,#fff 4px,#fca5a5 4px,#fca5a5 8px)" }}
                  title={color || "无底色"}
                  onClick={() => applyStyle({ bg: color })}
                />
              ))}
            </div>
          )}
        </div>

        {/* 字距 */}
        <div className="relative">
          <button
            className={`${toolBtn} ${menu === "ls" ? "bg-[var(--active)] text-[var(--head)]" : ""}`}
            title="字间距"
            onClick={() => setMenu(menu === "ls" ? null : "ls")}
          >
            字距 ▾
          </button>
          {menu === "ls" && (
            <div className="absolute left-0 top-full z-40 mt-1 flex w-28 flex-col rounded-md border border-[var(--line)] bg-[var(--panel)] p-1 shadow-xl">
              {SPACINGS.map((v) => (
                <button key={v} className="rounded px-2 py-0.5 text-left text-xs hover:bg-[var(--hover)]" onClick={() => applyStyle({ ls: v })}>
                  {v}px
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 行高 */}
        <div className="relative">
          <button
            className={`${toolBtn} ${menu === "lh" ? "bg-[var(--active)] text-[var(--head)]" : ""}`}
            title="行高"
            onClick={() => setMenu(menu === "lh" ? null : "lh")}
          >
            行高 ▾
          </button>
          {menu === "lh" && (
            <div className="absolute left-0 top-full z-40 mt-1 flex w-24 flex-col rounded-md border border-[var(--line)] bg-[var(--panel)] p-1 shadow-xl">
              {LINEHEIGHTS.map((v) => (
                <button key={v} className="rounded px-2 py-0.5 text-left text-xs hover:bg-[var(--hover)]" onClick={() => applyStyle({ lh: v })}>
                  {v}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 整块对齐 */}
        <div className="relative">
          <button
            className={`${toolBtn} ${menu === "align" ? "bg-[var(--active)] text-[var(--head)]" : ""}`}
            title="整块对齐"
            onClick={() => setMenu(menu === "align" ? null : "align")}
          >
            对齐 ▾
          </button>
          {menu === "align" && (
            <div className="absolute left-0 top-full z-40 mt-1 flex w-28 flex-col rounded-md border border-[var(--line)] bg-[var(--panel)] p-1 shadow-xl">
              {[
                ["left", "左对齐"],
                ["center", "居中"],
                ["right", "右对齐"],
              ].map(([v, label]) => (
                <button key={v} className="rounded px-2 py-0.5 text-left text-xs hover:bg-[var(--hover)]" onClick={() => { setAlignment(v); }}>
                  {label}
                </button>
              ))}
              <button className="rounded px-2 py-0.5 text-left text-xs text-[var(--muted)] hover:bg-[var(--hover)]" onClick={() => { setAlignment(null); }}>
                取消
                </button>
            </div>
          )}
        </div>

        {/* 背景图 */}
        <button
          className={toolBtn}
          title="给整个文字块铺一张背景图（从原料图片选）"
          onClick={() => setBgPicker(true)}
        >
          ▣ 背景图
        </button>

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
    {bgPicker && (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50"
        onMouseDown={keepFocus}
        onClick={() => setBgPicker(false)}
      >
        <div
          className="max-h-[86vh] w-[600px] overflow-auto rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-[var(--head)]">文字块背景</div>
              <div className="text-xs text-[var(--muted)]">纯色 / 渐变 / 本地图片 / 原料图片，导出 HTML 时一同保留</div>
            </div>
            <button className="rounded px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--hover)]" onClick={() => setBgPicker(false)}>
              关闭
            </button>
          </div>

          <button
            className="mb-4 w-full rounded-md border border-dashed border-[var(--line)] px-3 py-2 text-xs text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--head)]"
            onClick={() => applyBackgroundValue(null)}
          >
            清除当前背景
          </button>

          {/* 纯色 */}
          <div className="mb-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">纯色</div>
            <div className="grid grid-cols-9 gap-1.5">
              {BG_SOLIDS.map((c) => (
                <button
                  key={c}
                  className="h-7 rounded border border-[var(--line)] transition hover:scale-110 hover:border-[var(--accent)]"
                  style={{ background: c }}
                  title={c}
                  onClick={() => applyBackgroundValue(c)}
                />
              ))}
            </div>
          </div>

          {/* 渐变 */}
          <div className="mb-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">渐变</div>
            <div className="grid grid-cols-4 gap-1.5">
              {BG_GRADIENTS.map((g) => (
                <button
                  key={g}
                  className="h-9 rounded border border-[var(--line)] text-[9px] text-white/90 shadow-sm transition hover:border-[var(--accent)]"
                  style={{ backgroundImage: g }}
                  title={g}
                  onClick={() => applyBackgroundValue(g)}
                >
                  渐变
                </button>
              ))}
            </div>
          </div>

          {/* 本地图片 */}
          <div className="mb-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">本地图片</div>
            <button
              className="w-full rounded-md border border-dashed border-[var(--line)] px-3 py-2 text-xs text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--head)]"
              onClick={() => void pickBackgroundFile()}
            >
              📁 从本地选择图片
            </button>
          </div>

          {/* 原料图片 */}
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--muted)]">原料图片</div>
            {rawImages.length === 0 ? (
              <div className="py-4 text-center text-xs text-[var(--dim)]">原料里还没有图片，先复制一张图片吧</div>
            ) : (
              <div className="grid grid-cols-5 gap-2">
                {rawImages.map((item) => (
                  <button
                    key={item.id}
                    className="group overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel2)] text-left hover:border-[var(--accent)]"
                    title={item.imagePath ?? ""}
                    onClick={() => void applyBackgroundImage(item.imagePath)}
                  >
                    <img
                      src={convertFileSrc(item.imagePath ?? "")}
                      alt="原料图片"
                      className="h-16 w-full object-cover"
                    />
                    <div className="truncate px-1.5 py-1 text-[10px] text-[var(--muted)]">#{item.id}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    )}
    </>
  );
}
