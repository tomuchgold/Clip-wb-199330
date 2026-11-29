import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { useCaptureStore } from "../capture/store";
import type { LibraryItem } from "../library/types";
import { useRawStore } from "./store";

export default function RawStream({
  onPick,
}: {
  onPick: (item: LibraryItem) => void;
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
  } = useRawStore();
  const capture = useCaptureStore((s) => s.state);

  useEffect(() => {
    void load();
  }, [load]);

  const allSelected = items.length > 0 && selected.length === items.length;

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">原料</h2>
          <p className="mt-0.5 text-[11px] text-slate-400">复制到的内容 · 点一下插入</p>
        </div>
        <span
          title={capture.running ? (capture.paused ? "已暂停" : "捕获中") : "未开启"}
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
            capture.running && !capture.paused ? "bg-emerald-500" : "bg-slate-300"
          }`}
        />
      </div>

      {/* 多选工具栏 */}
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5">
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) => selectAll(e.target.checked)}
            className="h-3.5 w-3.5 accent-sky-600"
          />
          全选
        </label>
        <span className="text-[11px] text-slate-300">·</span>
        <button
          className="text-[11px] text-slate-500 hover:text-slate-800 disabled:opacity-40"
          onClick={() => clearSelection()}
          disabled={selected.length === 0}
        >
          取消选择
        </button>
        {selected.length > 0 && (
          <button
            className="ml-auto rounded bg-red-50 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-100"
            onClick={() => void removeSelected()}
          >
            删除选中 ({selected.length})
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {!loaded ? (
          <p className="px-1 py-4 text-center text-xs text-slate-400">加载中…</p>
        ) : items.length === 0 ? (
          <div className="px-1 py-10 text-center text-xs leading-5 text-slate-400">
            复制任意文字或图片
            <br />
            会自动出现在这里
          </div>
        ) : (
          items.map((item) => {
            const isSelected = selected.includes(item.id);
            return (
              <div
                key={item.id}
                className={`group relative cursor-pointer rounded-lg border bg-white p-2.5 pl-7 shadow-sm transition ${
                  isSelected
                    ? "border-sky-400 ring-1 ring-sky-200"
                    : "border-slate-200 hover:border-sky-300 hover:shadow"
                }`}
                onClick={() => onPick(item)}
                title="点击插入右侧文档"
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelect(item.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-2 top-3 z-10 h-3.5 w-3.5 accent-sky-600"
                  title="勾选以批量删除"
                />
                {item.kind === "image" && item.imagePath ? (
                  <img
                    src={convertFileSrc(item.imagePath)}
                    alt="剪贴板图片"
                    className="max-h-28 w-full rounded bg-slate-100 object-contain"
                  />
                ) : (
                  <p className="line-clamp-3 whitespace-pre-wrap break-words text-xs leading-5 text-slate-700">
                    {item.contentText || item.contentHtml || "（空内容）"}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-slate-200 px-4 py-2 text-[11px] text-slate-400">
        共 {items.length} 条{selected.length > 0 ? ` · 已选 ${selected.length}` : ""} · 勾选可批量删除
      </div>
    </aside>
  );
}
