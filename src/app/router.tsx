import { save } from "@tauri-apps/plugin-dialog";
import { useEffect } from "react";
import { subscribe, EVENTS } from "./events";
import { bridgeApi } from "../features/bridge/api";
import type { ExportFormat } from "../features/bridge/types";
import CaptureToggle from "../features/capture/components/CaptureToggle";
import ComposerCanvas from "../features/compose/components/ComposerCanvas";
import { useComposeStore } from "../features/compose/store";
import type { LibraryItem } from "../features/library/types";
import { platformApi } from "../features/platform/api";
import RawStream from "../features/workspace/RawStream";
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
  const { showError } = useToast();

  useEffect(() => {
    void loadPages();
    let cleanupRaw: (() => void) | undefined;
    let cleanupCompose: (() => void) | undefined;
    void bindRaw().then((fn) => {
      cleanupRaw = fn;
    });
    // 单窗口内页面/块变化统一在这里响应，ComposerCanvas 不再重复订阅
    void subscribe<void>(EVENTS.composeChanged, () => void loadPages()).then((fn) => {
      cleanupCompose = fn;
    });
    return () => {
      cleanupRaw?.();
      cleanupCompose?.();
    };
  }, [loadPages, bindRaw]);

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

  return (
    <div className="flex h-full flex-col bg-slate-100">
      {/* 顶栏：应用名 + 捕获 + 导出 */}
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5">
        <span className="text-base font-semibold text-slate-900">clip199</span>
        <span className="text-xs text-slate-300">|</span>
        <CaptureToggle compact />
        <div className="ml-auto flex items-center gap-2">
          {currentPageId && (
            <button
              className="rounded px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
              onClick={() => void bridgeApi.copyPageToClipboard(currentPageId)}
            >
              复制全文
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
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-1.5">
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
              className={`text-[11px] ${page.id === currentPageId ? "text-slate-300" : "text-slate-300 group-hover:text-slate-500"}`}
              onClick={() => {
                const next = window.prompt("重命名页面", page.title);
                if (next) void renamePage(page.id, next);
              }}
              title="重命名"
            >
              ✎
            </button>
            <button
              className={`text-[11px] ${page.id === currentPageId ? "text-slate-300" : "text-slate-300 group-hover:text-red-500"}`}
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

      {/* 主体：左原料流 + 右编辑器 */}
      <div className="flex min-h-0 flex-1">
        <RawStream onPick={(item) => void handlePick(item)} />
        <ComposerCanvas embedded />
      </div>
    </div>
  );
}

export default function Router() {
  // 单窗口：不再按窗口标签分流，永远渲染同一个编辑器。
  return <Workspace />;
}
