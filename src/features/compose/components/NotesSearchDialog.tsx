import { useEffect, useRef, useState } from "react";
import { useToast } from "../../../app/providers";
import { composeApi } from "../api";
import { useComposeStore } from "../store";
import type { NoteSearchHit } from "../types";

/** 把命中片段按偏移切成 [前, 命中, 后] 三段，命中段高亮。 */
function highlightParts(hit: NoteSearchHit): [string, string, string] {
  const chars = Array.from(hit.snippet);
  const start = Math.max(0, Math.min(hit.matchStart, chars.length));
  const end = Math.min(chars.length, start + Math.max(1, hit.matchLen));
  return [
    chars.slice(0, start).join(""),
    chars.slice(start, end).join(""),
    chars.slice(end).join(""),
  ];
}

/** 全局笔记搜索：跨所有页面的标题与正文，命中高亮，点击跳转定位。 */
export default function NotesSearchDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<NoteSearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);
  const { showError } = useToast();
  const selectPage = useComposeStore((s) => s.selectPage);
  const setPreview = useComposeStore((s) => s.setPreview);

  // 打开时聚焦输入框，清空上次结果
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setSearched(false);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  // 输入防抖搜索，用序号丢弃过期结果
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setSearched(false);
      setBusy(false);
      return;
    }
    setBusy(true);
    const seq = ++requestSeq.current;
    const timer = window.setTimeout(() => {
      void composeApi
        .searchNotes(q)
        .then((result) => {
          if (seq !== requestSeq.current) return;
          setHits(result);
          setSearched(true);
        })
        .catch((e) => {
          if (seq !== requestSeq.current) return;
          showError(String(e));
        })
        .finally(() => {
          if (seq === requestSeq.current) setBusy(false);
        });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, open, showError]);

  if (!open) return null;

  const jumpTo = async (hit: NoteSearchHit) => {
    onClose();
    setPreview(false); // 定位需要编辑态的 data-block-id
    await selectPage(hit.pageId);
    // 等页面渲染完再滚动到目标块
    window.setTimeout(() => {
      const selector = hit.blockId
        ? `[data-block-id="${hit.blockId}"]`
        : ".page-surface input";
      const el = document.querySelector<HTMLElement>(selector);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (el) {
        el.classList.add("note-search-flash");
        window.setTimeout(() => el.classList.remove("note-search-flash"), 1600);
      }
    }, 120);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[min(680px,92vw)] overflow-hidden rounded-xl bg-[var(--panel)] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-5 py-3">
          <span className="text-base">🔎</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && hits.length) void jumpTo(hits[0]);
            }}
            placeholder="搜索所有笔记的标题与正文…"
            className="flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
          />
          {busy && <span className="text-xs text-[var(--dim)]">搜索中…</span>}
          <button
            onClick={onClose}
            title="关闭 (Esc)"
            className="rounded px-2 py-1 text-xs text-[var(--dim)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
          >
            ✕
          </button>
        </div>

        <div className="max-h-[62vh] overflow-y-auto px-3 py-2">
          {!query.trim() ? (
            <p className="px-3 py-8 text-center text-xs text-[var(--dim)]">
              输入关键词，搜索全部笔记（标题 + 正文）
            </p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[var(--dim)]">
              {searched ? "没有找到匹配的笔记" : "搜索中…"}
            </p>
          ) : (
            <>
              <p className="px-3 py-1 text-[10px] text-[var(--dim)]">
                共 {hits.length} 条结果 · 回车打开第一条
              </p>
              {hits.map((hit, i) => {
                const [before, match, after] = highlightParts(hit);
                return (
                  <button
                    key={`${hit.pageId}-${hit.blockId}-${i}`}
                    onClick={() => void jumpTo(hit)}
                    className="mb-1 block w-full rounded-lg border border-transparent px-3 py-2 text-left transition hover:border-[var(--line)] hover:bg-[var(--hover)]"
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] text-[var(--dim)]">
                      <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                        {hit.kind === "title" ? "标题" : "正文"}
                      </span>
                      <span className="truncate">{hit.pageTitle}</span>
                    </div>
                    <div className="text-xs leading-6 text-[var(--text)]">
                      {before}
                      <mark className="rounded bg-[#fef08a] px-0.5 text-[#1f2937]">{match}</mark>
                      {after}
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
