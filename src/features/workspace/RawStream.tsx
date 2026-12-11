import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { useCaptureStore } from "../capture/store";
import type { LibraryItem } from "../library/types";
import { useRawStore } from "./store";

type TimeTone = {
  label: string;
  bar: string;
  bgA: string;
  bgB: string;
};

type NumberedItem = {
  item: LibraryItem;
  seq: number;
};

type DateGroup = {
  key: string;
  label: string;
  firstSeq: number;
  entries: NumberedItem[];
};

function normalizeCapturedAt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return Date.now();
  // 兼容历史数据里可能存在的秒级时间戳
  return value < 100_000_000_000 ? value * 1000 : value;
}

function dateKeyOf(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dayLabelOf(ts: number): string {
  const date = new Date(ts);
  const key = dateKeyOf(date);

  const today = new Date();
  if (key === dateKeyOf(today)) {
    return `今天 · ${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  }

  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (key === dateKeyOf(yesterday)) {
    return `昨天 · ${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
  }

  const week = ["日", "一", "二", "三", "四", "五", "六"][date.getDay()];
  return `${key} · 周${week}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatCardTime(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatFullTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function toneOf(ts: number): TimeTone {
  const hour = new Date(ts).getHours();
  if (hour < 8) {
    return {
      label: "深夜/清晨",
      bar: "#7c8cf8",
      bgA: "rgba(124, 140, 248, 0.07)",
      bgB: "rgba(124, 140, 248, 0.12)",
    };
  }
  if (hour < 16) {
    return {
      label: "白天",
      bar: "#d39a24",
      bgA: "rgba(211, 154, 36, 0.07)",
      bgB: "rgba(211, 154, 36, 0.12)",
    };
  }
  return {
    label: "傍晚/夜间",
    bar: "#e070a5",
    bgA: "rgba(224, 112, 165, 0.07)",
    bgB: "rgba(224, 112, 165, 0.12)",
  };
}

export default function RawStream({
  onPick,
  onInsertAll,
  width,
  compact,
  onTogglePin,
  usedIds,
}: {
  onPick: (item: LibraryItem) => void;
  onInsertAll?: (ids: number[]) => void;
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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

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

  // 按日期汇总折叠；保留当前列表顺序，并给每条原料一个稳定序号。
  const groups = useMemo<DateGroup[]>(() => {
    const seqById = new Map<number, number>();
    shown.forEach((item, index) => seqById.set(item.id, index + 1));

    const byKey = new Map<string, DateGroup>();
    shown.forEach((item) => {
      const ts = normalizeCapturedAt(item.capturedAt);
      const key = dateKeyOf(new Date(ts));
      const seq = seqById.get(item.id) ?? 0;
      const existing = byKey.get(key);
      if (existing) {
        existing.entries.push({ item, seq });
        return;
      }
      byKey.set(key, {
        key,
        label: dayLabelOf(ts),
        firstSeq: seq,
        entries: [{ item, seq }],
      });
    });

    return Array.from(byKey.values()).sort((a, b) => a.firstSeq - b.firstSeq);
  }, [shown]);

  const allSelected = shown.length > 0 && shown.every((i) => selected.includes(i.id));

  /** 一键按顺序插入：有勾选就用勾选的，否则用当前全部原料，保持列表顺序 */
  const insertOrder = (): number[] => {
    const picked = selected.length > 0 ? shown.filter((i) => selected.includes(i.id)) : shown;
    return picked.map((i) => i.id);
  };
  const insertCount = selected.length > 0 ? shown.filter((i) => selected.includes(i.id)).length : shown.length;

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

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
        {onInsertAll && insertCount > 0 && (
          <span className="flex items-center gap-1">
            <button
              className="rounded bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition hover:opacity-80"
              onClick={() => onInsertAll(insertOrder())}
              title="按当前列表顺序插入右侧（有勾选则插勾选的）；默认最新在前"
            >
              ⤵ 顺序插入 {insertCount} 条
            </button>
            <button
              className="rounded border border-[var(--line)] px-2 py-1 text-[11px] font-medium text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => onInsertAll(insertOrder().slice().reverse())}
              title="按相反顺序插入右侧：最早一条排第一，最新一条排最后"
            >
              ⤴ 反序插入
            </button>
          </span>
        )}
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
          groups.map((group) => {
            const isGroupCollapsed = collapsed.has(group.key);
            return (
              <section key={group.key} className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className="sticky top-0 z-10 flex w-full items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel2)] px-2 py-1 text-left shadow-sm transition hover:border-[var(--hover-line)]"
                  title={isGroupCollapsed ? "展开这一天" : "折叠这一天"}
                >
                  <span className="w-3 shrink-0 text-[10px] text-[var(--dim)]">
                    {isGroupCollapsed ? "▶" : "▼"}
                  </span>
                  <span className="truncate text-[11px] font-semibold text-[var(--soft)]">
                    {group.label}
                  </span>
                  <span className="ml-auto shrink-0 rounded bg-[var(--pill-bg)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                    {group.entries.length} 条
                  </span>
                </button>

                {!isGroupCollapsed &&
                  group.entries.map(({ item, seq }) => {
                    const isSelected = selected.includes(item.id);
                    // 只要有图片路径就显示缩略图，不再依赖 kind 字段是否恰好为 image
                    const isImage = Boolean(item.imagePath);
                    const ts = normalizeCapturedAt(item.capturedAt);
                    const tone = toneOf(ts);
                    const alt = seq % 2 === 0;

                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/x-clip199-item", String(item.id));
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        className={`group relative flex cursor-pointer items-center gap-2 rounded-md border border-l-4 px-2 py-1.5 transition ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--active)]"
                            : "border-[var(--line)] hover:border-[var(--hover-line)] hover:bg-[var(--hover)]"
                        }`}
                        style={{
                          borderLeftColor: tone.bar,
                          backgroundColor: isSelected ? undefined : alt ? tone.bgB : tone.bgA,
                        }}
                        onClick={() => onPick(item)}
                        title={`点击插入 · 拖到右侧指定位置\n${formatFullTime(ts)} · ${tone.label}`}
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
                            <span className="shrink-0 rounded bg-[var(--panel2)] px-1 font-mono text-[9px] text-[var(--muted)]">
                              #{String(seq).padStart(3, "0")}
                            </span>
                            <span
                              className="shrink-0 text-[10px] text-[var(--dim)]"
                              title={formatFullTime(ts)}
                            >
                              {formatCardTime(ts)}
                            </span>
                            <span className="shrink-0 text-[9px]" style={{ color: tone.bar }}>
                              {tone.label}
                            </span>
                          </div>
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
                  })}
              </section>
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
