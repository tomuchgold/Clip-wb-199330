import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { useCaptureStore } from "../capture/store";
import type { LibraryItem } from "../library/types";
import { useRawStore } from "./store";

export default function RawStream({
  onPick,
  width,
  compact,
  onTogglePin,
  usedIds,
}: {
  onPick: (item: LibraryItem) => void;
  width: number;
  compact: boolean;
  onTogglePin?: (item: LibraryItem) => void;
  usedIds?: Set<number>;
}) {
  const {
    items,
    loaded,
    selected,
    load,
    toggleSelect,
    selectAll,
    clearSelection,
    removeSelected,
    error,
    clearError,
  } = useRawStore();
  const capture = useCaptureStore((s) => s.state);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void load();
  }, [load]);

  // 本地按文字内容过滤（保留图片项）
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        (item.contentText ?? "").toLowerCase().includes(q) ||
        (item.contentHtml ?? "").toLowerCase().includes(q) ||
        item.kind === "image",
    );
  }, [items, query]);

  const allSelected = shown.length > 0 && shown.every((i) => selected.includes(i.id));

  return (
    <aside
      className="flex shrink-0 flex-col border-r border-[var(--line)] bg-[var(--panel)]"
      style={{ width }}
    >
      <div
        className={`flex items-center justify-between border-b border-[var(--line)] ${
          compact ? "px-3 py-2" : "px-4 py-3"
        }`}
      >
        <div>
          <h2 className="text-sm font-semibold text-[var(--head)]">原料</h2>
          {!compact && (
            <p className="mt-0.5 text-[11px] text-[var(--dim)]">点击插入 · 可拖到右侧</p>
          )}
        </div>
        <span
          title={capture.running ? (capture.paused ? "已暂停" : "捕获中") : "未开启"}
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
            capture.running && !capture.paused ? "bg-[var(--green)]" : "bg-[var(--dim)]"
          }`}
        />
      </div>

      {/* 搜索框 */}
      <div className="border-b border-[var(--line)] px-3 py-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索原料文字…"
          className="w-full rounded-md border border-[var(--line)] bg-[var(--input)] px-2.5 py-1.5 text-xs text-[var(--text)] outline-none transition placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--ring)]"
        />
      </div>

      {/* 多选工具栏 */}
      <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--panel2)] px-3 py-1.5">
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--muted)]">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) => selectAll(e.target.checked)}
            className="h-3.5 w-3.5"
          />
          全选
        </label>
        <span className="text-[11px] text-[var(--dim)]">·</span>
        <button
          className="text-[11px] text-[var(--muted)] transition hover:text-[var(--head)] disabled:opacity-40"
          onClick={() => clearSelection()}
          disabled={selected.length === 0}
        >
          取消选择
        </button>
        {selected.length > 0 && (
          <button
            className="ml-auto rounded bg-[var(--danger-bg)] px-2 py-1 text-[11px] font-medium text-[var(--danger)] transition hover:opacity-80"
            onClick={() => void removeSelected()}
          >
            删除选中 ({selected.length})
          </button>
        )}
      </div>

      {error && (
        <div className="mx-2 mt-2 flex items-center gap-2 rounded border border-[var(--danger)] bg-[var(--danger-bg)] px-2 py-1.5 text-[11px] text-[var(--danger)]">
          <span className="min-w-0 flex-1 break-all">{error}</span>
          <button onClick={clearError} className="shrink-0 px-1" title="关闭提示">
            ✕
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {!loaded ? (
          <p className="px-1 py-4 text-center text-xs text-[var(--dim)]">加载中…</p>
        ) : shown.length === 0 ? (
          <div className="px-1 py-10 text-center text-xs leading-5 text-[var(--dim)]">
            {query ? "没有匹配的原料" : "复制任意文字或图片，会自动出现在这里"}
          </div>
        ) : (
          shown.map((item) => {
            const isSelected = selected.includes(item.id);
            // 只要有图片路径就显示缩略图，不再依赖 kind 字段是否恰好为 image
            const isImage = Boolean(item.imagePath);
            return (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-clip199-item", String(item.id));
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className={`group relative flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 transition ${
                  isSelected
                    ? "border-[var(--accent)] bg-[var(--active)]"
                    : "border-[var(--line)] bg-[var(--panel)] hover:border-[var(--hover-line)] hover:bg-[var(--hover)]"
                }`}
                onClick={() => onPick(item)}
                title="点击插入 · 拖到右侧指定位置"
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelect(item.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="h-3.5 w-3.5 shrink-0"
                  title="勾选以批量删除"
                />
                {isImage ? (
                  <img
                    src={convertFileSrc(item.imagePath!)}
                    alt="剪贴板图片"
                    className={`${compact ? "h-10 w-10" : "h-14 w-14"} shrink-0 rounded border border-[var(--line-soft)] bg-[var(--panel2)] object-cover`}
                  />
                ) : (
                  <div
                    className={`flex ${compact ? "h-10 w-10 text-sm" : "h-14 w-14 text-lg"} shrink-0 items-center justify-center rounded bg-[var(--panel2)] text-[var(--dim)]`}
                  >
                    T
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    {item.isPinned && <span title="已置顶">📌</span>}
                    {usedIds?.has(item.id) && (
                      <span
                        className="rounded bg-[var(--green-bg)] px-1 text-[9px] text-[var(--green)]"
                        title="已插入过文档"
                      >
                        已用
                      </span>
                    )}
                  </div>
                  {isImage ? (
                    <p className="text-[11px] font-medium text-[var(--soft)]">图片</p>
                  ) : (
                    <p
                      className="truncate text-xs leading-5 text-[var(--text)]"
                      title={item.contentText || item.contentHtml || "（空内容）"}
                    >
                      {item.contentText || item.contentHtml || "（空内容）"}
                    </p>
                  )}
                </div>
                {onTogglePin && (
                  <button
                    className={`shrink-0 rounded px-1 text-sm leading-6 transition ${
                      item.isPinned
                        ? "bg-[var(--pill-bg)] text-[var(--gold)]"
                        : "text-[var(--dim)] hover:bg-[var(--hover)] hover:text-[var(--gold)]"
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(item);
                    }}
                    title={item.isPinned ? "取消置顶" : "置顶"}
                  >
                    {item.isPinned ? "★" : "☆"}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-[var(--line)] px-4 py-2 text-[11px] text-[var(--dim)]">
        共 {shown.length} 条{selected.length > 0 ? ` · 已选 ${selected.length}` : ""} · 勾选可批量删除
      </div>
    </aside>
  );
}
