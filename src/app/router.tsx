import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { subscribe, EVENTS } from "./events";
import { bridgeApi } from "../features/bridge/api";
import type { ExportFormat } from "../features/bridge/types";
import CaptureToggle from "../features/capture/components/CaptureToggle";
import { composeApi } from "../features/compose/api";
import ComposerCanvas from "../features/compose/components/ComposerCanvas";
import { useComposeStore } from "../features/compose/store";
import type { LibraryItem } from "../features/library/types";
import { platformApi } from "../features/platform/api";
import RawStream from "../features/workspace/RawStream";
import { useLayoutStore, type EditorWidth } from "../features/workspace/layoutStore";
import { useRawStore } from "../features/workspace/store";
import { useToast } from "./providers";

function Workspace() {
  const {
    currentPageId,
    pages,
    loadPages,
    selectPage,
    createPage,
    renamePage,
    deletePage,
    refreshBlocks,
  } = useComposeStore();
  const bindRaw = useRawStore((s) => s.bind);
  const togglePin = useRawStore((s) => s.togglePin);
  const { sidebarWidth, compact, editorWidth, setSidebarWidth, setCompact, setEditorWidth } =
    useLayoutStore();
  const { showError } = useToast();
  const [usedIds, setUsedIds] = useState<Set<number>>(new Set());
  const [showLayout, setShowLayout] = useState(false);
  const dragging = useRef(false);

  useEffect(() => {
    void loadPages();
    void composeApi.usedItemIds().then((ids) => setUsedIds(new Set(ids))).catch(() => undefined);
    let cleanupRaw: (() => void) | undefined;
    let cleanupCompose: (() => void) | undefined;
    void bindRaw().then((fn) => {
      cleanupRaw = fn;
    });
    // 页面/块变化统一在这里响应；同时刷新"已用"标记
    void subscribe<void>(EVENTS.composeChanged, () => {
      void loadPages();
      void composeApi.usedItemIds().then((ids) => setUsedIds(new Set(ids))).catch(() => undefined);
    }).then((fn) => {
      cleanupCompose = fn;
    });
    // 原料插入为块后，当前窗口不会收到 composeChanged 之外的刷新，这里主动同步一次
    void subscribe<void>(EVENTS.libraryChanged, () => {
      void composeApi.usedItemIds().then((ids) => setUsedIds(new Set(ids))).catch(() => undefined);
    }).then(() => undefined);
    return () => {
      cleanupRaw?.();
      cleanupCompose?.();
    };
  }, [loadPages, bindRaw]);

  // 拖动分隔线
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      setSidebarWidth(e.clientX);
    };
    const onUp = () => {
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [setSidebarWidth]);

  // 点原料：确保有页面 → 插入为块 → 刷新画布。全程不切窗口。
  const handlePick = async (item: LibraryItem) => {
    try {
      let pageId = currentPageId;
      if (!pageId) {
        const page = await createPage("未命名页面");
        pageId = page.id;
      }
      await bridgeApi.insertItemAsBlock(item.id, pageId);
      await refreshBlocks(pageId);
      const ids = await composeApi.usedItemIds();
      setUsedIds(new Set(ids));
    } catch (error) {
      showError(String(error));
    }
  };

  const newPage = async () => {
    try {
      await createPage("未命名页面");
    } catch (error) {
      showError(String(error));
    }
  };

  const exportAs = async (format: ExportFormat) => {
    if (!currentPageId) {
      showError("请先创建一个页面");
      return;
    }
    try {
      const path = await save({
        defaultPath: format === "html" ? "clip199.html" : "clip199.pdf",
        filters: [
          {
            name: format === "html" ? "HTML 文档" : "PDF 打印源",
            extensions: [format === "html" ? "html" : "pdf"],
          },
        ],
      });
      if (!path) return;
      const written =
        format === "html"
          ? await bridgeApi.exportHtml(currentPageId, path)
          : await bridgeApi.exportPdf(currentPageId, path);
      window.alert(
        format === "html"
          ? `HTML 已导出：${written}`
          : `打印源已生成：${written}\n请在打开的页面中打印保存为 PDF。`,
      );
    } catch (error) {
      showError(String(error));
    }
  };

  const copyRichText = async () => {
    if (!currentPageId) {
      showError("请先创建一个页面");
      return;
    }
    try {
      await bridgeApi.copyPageAsRichText(currentPageId);
    } catch (error) {
      showError(String(error));
    }
  };

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    dragging.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  return (
    <div className="flex h-full flex-col bg-slate-100">
      {/* 顶栏：应用名 + 捕获 + 导出 */}
      <header
        className={`flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white ${
          compact ? "px-3 py-1.5" : "px-4 py-2.5"
        }`}
      >
        <span className="text-base font-semibold text-slate-900">clip199</span>
        <span className="text-xs text-slate-300">|</span>
        <CaptureToggle compact />
        <div className="ml-auto flex items-center gap-2">
          {/* 布局设置入口 */}
          <div className="relative">
            <button
              className={`rounded px-2.5 py-1.5 text-xs ${
                showLayout ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
              onClick={() => setShowLayout((v) => !v)}
              title="布局设置"
            >
              布局 ▾
            </button>
            {showLayout && (
              <div className="absolute right-0 top-full z-30 mt-1 w-60 rounded-lg border border-slate-200 bg-white p-3 shadow-xl">
                <div className="mb-2 text-[11px] font-semibold text-slate-500">左侧原料栏宽度</div>
                <div className="mb-3 flex items-center gap-2">
                  <input
                    type="range"
                    min={160}
                    max={720}
                    step={10}
                    value={sidebarWidth}
                    onChange={(e) => setSidebarWidth(Number(e.target.value))}
                    className="h-1.5 w-full accent-sky-600"
                  />
                  <span className="w-10 shrink-0 text-right text-[11px] text-slate-500">
                    {sidebarWidth}px
                  </span>
                </div>
                <div className="mb-2 text-[11px] font-semibold text-slate-500">编辑区宽度</div>
                <div className="mb-3 grid grid-cols-3 gap-1">
                  {(
                    [
                      { key: "narrow", label: "适中" },
                      { key: "wide", label: "宽" },
                      { key: "full", label: "铺满" },
                    ] as { key: EditorWidth; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      className={`rounded px-2 py-1.5 text-[11px] ${
                        editorWidth === opt.key
                          ? "bg-sky-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                      onClick={() => setEditorWidth(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center justify-between rounded px-1 py-1">
                  <span className="text-[11px] font-semibold text-slate-500">紧凑模式</span>
                  <input
                    type="checkbox"
                    checked={compact}
                    onChange={(e) => setCompact(e.target.checked)}
                    className="h-4 w-4 accent-sky-600"
                  />
                </label>
              </div>
            )}
          </div>
          {currentPageId && (
            <button
              className="rounded px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
              onClick={() => void bridgeApi.copyPageToClipboard(currentPageId)}
            >
              复制全文
            </button>
          )}
          {currentPageId && (
            <button
              className="rounded px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
              onClick={() => void copyRichText()}
              title="带格式复制，可直接粘贴到微信 / Word"
            >
              复制富文本
            </button>
          )}
          <button
            className="rounded px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
            onClick={() => void exportAs("html")}
          >
            导出 HTML
          </button>
          <button
            className="rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-700"
            onClick={() => void exportAs("pdf")}
          >
            导出 PDF
          </button>
          <button
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            onClick={() => void platformApi.quit()}
            title="退出"
          >
            ⏻
          </button>
        </div>
      </header>

      {/* 页面标签条 */}
      <div
        className={`flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white ${
          compact ? "px-2 py-1" : "px-3 py-1.5"
        }`}
      >
        {pages.map((page) => (
          <div
            key={page.id}
            className={`group flex shrink-0 items-center gap-1 rounded px-2.5 py-1 text-xs ${
              page.id === currentPageId
                ? "bg-slate-900 text-white"
                : "text-slate-500 hover:bg-slate-100"
            }`}
          >
            <button onClick={() => void selectPage(page.id)} className="max-w-40 truncate">
              {page.title}
            </button>
            <button
              className="text-[11px] text-slate-300 group-hover:text-slate-500"
              onClick={() => {
                const next = window.prompt("重命名页面", page.title);
                if (next) void renamePage(page.id, next);
              }}
              title="重命名"
            >
              ✎
            </button>
            <button
              className="text-[11px] text-slate-300 group-hover:text-red-500"
              onClick={() => void deletePage(page.id)}
              title="删除"
            >
              ×
            </button>
          </div>
        ))}
        <button
          className="shrink-0 rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          onClick={() => void newPage()}
          title="新建页面"
        >
          + 新页面
        </button>
      </div>

      {/* 主体：可调宽原料流 + 拖动条 + 编辑器 */}
      <div className="flex min-h-0 flex-1">
        <RawStream
          onPick={(item) => void handlePick(item)}
          width={sidebarWidth}
          compact={compact}
          usedIds={usedIds}
          onTogglePin={(item) => void togglePin(item)}
        />
        {/* 拖动分隔线 */}
        <div
          className="w-1.5 shrink-0 cursor-col-resize bg-slate-200 transition hover:bg-sky-400"
          onMouseDown={startDrag}
          title="拖动调整左侧宽度"
        />
        <ComposerCanvas embedded compact={compact} editorWidth={editorWidth} />
      </div>
    </div>
  );
}

export default function Router() {
  // 单窗口：不再按窗口标签分流，永远渲染同一个编辑器。
  return <Workspace />;
}
