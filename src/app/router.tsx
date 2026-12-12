import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { subscribe, EVENTS } from "./events";
import { bridgeApi } from "../features/bridge/api";
import type { ExportFormat } from "../features/bridge/types";
import CaptureToggle from "../features/capture/components/CaptureToggle";
import { composeApi } from "../features/compose/api";
import ComposerCanvas from "../features/compose/components/ComposerCanvas";
import NotesSearchDialog from "../features/compose/components/NotesSearchDialog";
import { useComposeStore } from "../features/compose/store";
import AiSettingsDialog from "../features/ai/AiSettingsDialog";
import PreferencesDialog from "../features/settings/components/PreferencesDialog";
import type { LibraryItem } from "../features/library/types";
import { platformApi } from "../features/platform/api";
import { useBlockLayer } from "../features/compose/blockLayer";
import RawStream from "../features/workspace/RawStream";
import ThemePicker from "../features/workspace/ThemePicker";
import { useLayoutStore, type EditorWidth } from "../features/workspace/layoutStore";
import { useRawStore } from "../features/workspace/store";
import { useToast } from "./providers";
import { licenseApi, type LicenseStatus } from "../features/license/api";

const APP_NAME = "clip19933027884";

/** 顶栏授权徽章：显示试用剩余 / 已激活；过期时醒目提示，点击打开设置 */
function LicenseBadge({ onClick }: { onClick: () => void }) {
  const [s, setS] = useState<LicenseStatus | null>(null);
  useEffect(() => {
    void licenseApi.statusV2().then(setS).catch(() => setS(null));
  }, []);
  if (!s) return null;
  const text = s.source === "online"
    ? "在线授权"
    : s.permanent
      ? "已授权"
      : s.activated
        ? "已激活"
        : `试用 ${s.trialDaysLeft} 天`;
  return (
    <button
      onClick={onClick}
      title={s.message}
      className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
        s.active
          ? "bg-[var(--green)]/10 text-[var(--green)] hover:bg-[var(--green)]/20"
          : "bg-[var(--danger)] text-white hover:opacity-90"
      }`}
    >
      {s.active ? text : "已过期 · 续费"}
    </button>
  );
}

/** 年月日时分秒，例如 20261130175730 */
function exportStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(
    d.getMinutes(),
  )}${p(d.getSeconds())}`;
}

/** 文件名里的标题：去掉系统不允许的字符，太长就截断 */
function safeTitle(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\n\r\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .trim();
  return cleaned || "未命名";
}


/**
 * 顶栏显示名：点一下就改，回车 / 失焦生效，Esc 取消。
 * 存在 localStorage，只影响界面，不写业务库。
 */
function AppNameEditor() {
  const appName = useLayoutStore((s) => s.appName);
  const setAppName = useLayoutStore((s) => s.setAppName);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(appName);
  const [version, setVersion] = useState("");

  useEffect(() => {
    void platformApi.appInfo()
      .then((info) => setVersion(info.version || ""))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setDraft(appName);
    // 窗口标题带版本号，托盘提示仍是安装名
    void getCurrentWindow()
      .setTitle(version ? `${appName} v${version}` : appName)
      .catch(() => undefined);
  }, [appName, version]);

  if (!editing) {
    return (
      <button
        className="flex max-w-64 items-baseline gap-1.5 rounded px-1 text-base font-semibold tracking-tight text-[var(--head)] transition hover:bg-[var(--hover)]"
        onClick={() => {
          setDraft(appName);
          setEditing(true);
        }}
        title="点一下改成你喜欢的名字"
      >
        <span className="truncate">{appName}</span>
        {version && <span className="shrink-0 text-xs font-normal text-[var(--dim)]">v{version}</span>}
      </button>
    );
  }

  return (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setAppName(draft);
        setEditing(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          setAppName(draft);
          setEditing(false);
        }
        if (e.key === "Escape") {
          setDraft(appName);
          setEditing(false);
        }
      }}
      className="w-48 rounded border border-[var(--accent)] bg-[var(--input)] px-1.5 py-0.5 text-base font-semibold text-[var(--head)] outline-none"
      placeholder="给这个名字起个名"
    />
  );
}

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
    checkedIds,
    clearChecked,
    mergeBlocks,
    preview,
    setPreview,
    addDivider,
    insertMedia,
    insertTemplate,
  } = useComposeStore();
  const clearLayerOrders = useBlockLayer((s) => s.clearOrders);
  const bindRaw = useRawStore((s) => s.bind);
  const togglePin = useRawStore((s) => s.togglePin);
  const {
    sidebarWidth,
    compact,
    editorWidth,
    layerOrder,
    setLayerOrder,
    appName,
    setSidebarWidth,
    setCompact,
    setEditorWidth,
    setAppName,
  } = useLayoutStore();
  const { showError } = useToast();
  const [usedIds, setUsedIds] = useState<Set<number>>(new Set());
  const [showLayout, setShowLayout] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [showNotesSearch, setShowNotesSearch] = useState(false);
  const dragging = useRef(false);

  // Ctrl/Cmd + F：打开全局笔记搜索（拦截浏览器查找）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setShowNotesSearch(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  // 一键把原料插入右侧：ids 已由左侧按选定顺序排好（顺序或反序）
  const handleInsertAll = async (ids: number[]) => {
    if (ids.length === 0) return;
    try {
      let pageId = currentPageId;
      if (!pageId) {
        const page = await createPage("未命名页面");
        pageId = page.id;
      }
      const inserted = await bridgeApi.insertItemsInOrder(ids, pageId);
      await refreshBlocks(pageId);
      const used = await composeApi.usedItemIds();
      setUsedIds(new Set(used));
      window.alert(`已插入 ${inserted.length} 条原料到右侧当前页（跳过 ${ids.length - inserted.length} 条无效项）。`);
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

  const pickFile = async (exts: string[], name: string) => {
    const picked = await open({ multiple: false, filters: [{ name, extensions: exts }] });
    return typeof picked === "string" ? picked : null;
  };

  const insertImage = async () => {
    if (!currentPageId) {
      showError("请先创建一个页面");
      return;
    }
    const path = await pickFile(["png", "jpg", "jpeg", "gif", "webp", "bmp"], "图片");
    if (path) await insertMedia(path).catch((e) => showError(String(e)));
  };

  const insertAudio = async () => {
    if (!currentPageId) {
      showError("请先创建一个页面");
      return;
    }
    const path = await pickFile(["mp3", "m4a", "wav", "ogg", "flac", "aac"], "音频");
    if (path) await insertMedia(path).catch((e) => showError(String(e)));
  };

  const insertVideo = async () => {
    if (!currentPageId) {
      showError("请先创建一个页面");
      return;
    }
    const path = await pickFile(["mp4", "webm", "mov", "m4v", "mkv", "avi"], "视频");
    if (path) await insertMedia(path).catch((e) => showError(String(e)));
  };

  const openHtml = async () => {
    const path = await pickFile(["html", "htm"], "clip199 文档");
    if (!path) return;
    try {
      const page = await bridgeApi.importHtml(path);
      await loadPages();
      await selectPage(page.id);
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
      const page = pages.find((p) => p.id === currentPageId);
      const base = `${exportStamp()}-${APP_NAME}-${safeTitle(page?.title ?? "未命名")}`;

      // 幻灯片工具：选一个文件夹作为输出目录（每块一张幻灯片）
      if (format === "slideshow") {
        const dir = await open({ directory: true, multiple: false, title: "选择幻灯片工具的输出文件夹" });
        if (!dir || typeof dir !== "string") return;
        const target = `${dir}/${base}-slides`;
        const written = await bridgeApi.exportSlideshowTool(currentPageId, target);
        window.alert(
          `幻灯片工具已导出到文件夹：${written}\n\n双击其中的 index.html 用浏览器打开即可编辑 / 播放。\nreveal.js 已内置，完全离线可用。`,
        );
        return;
      }

      const ext = format === "html" ? "html" : format === "docx" ? "docx" : "pdf";
      const label = format === "html" ? "HTML 文档" : format === "docx" ? "Word 文档" : "PDF 打印源";
      const path = await save({
        defaultPath: `${base}.${ext}`,
        filters: [{ name: label, extensions: [ext] }],
      });
      if (!path) return;
      const written =
        format === "html"
          ? await bridgeApi.exportHtml(currentPageId, path)
          : format === "docx"
            ? await bridgeApi.exportDocx(currentPageId, path)
            : await bridgeApi.exportPdf(currentPageId, path);
      window.alert(
        format === "html"
          ? `HTML 已导出：${written}`
          : format === "docx"
            ? `Word 文档已导出：${written}`
            : `打印源已生成：${written}\n请在打开的页面中打印保存为 PDF。`,
      );
    } catch (error) {
      showError(String(error));
    }
  };

  const exportAllAsHtml = async () => {
    try {
      const dir = await open({ directory: true, multiple: false, title: "选择全部导出的输出文件夹" });
      if (!dir || typeof dir !== "string") return;
      const stamp = exportStamp();
      const target = `${dir}/${stamp}-clip19933027884-全部导出`;
      const [index, files] = await bridgeApi.exportAllHtml(target, stamp);
      window.alert(
        `已导出 ${files.length - 1} 个页面到文件夹：${target}\n\n索引：${index}\n\n每个页面是单独 HTML（图片/音频已内嵌），点 index.html 可打开索引逐个查看。`,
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
    <div className="flex h-full flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* 顶栏：应用名 + 捕获 + 导出 */}
      <header
        className={`flex shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] ${
          compact ? "px-3 py-1.5" : "px-4 py-2.5"
        }`}
      >
        <AppNameEditor />
        <LicenseBadge onClick={() => setShowPreferences(true)} />
        <span className="text-xs text-[var(--dim)]">|</span>
        <button
          onClick={() => setShowNotesSearch(true)}
          title="搜索所有笔记（Ctrl/Cmd + F）"
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
        >
          🔎 搜索笔记
        </button>
        <CaptureToggle compact />
        <div className="ml-auto flex items-center gap-1.5">
          {/* 编辑工具：合并 / 插图 / 音频 / 分隔线 / 预览 */}
          <div className="flex items-center gap-1">
            {checkedIds.length >= 2 && (
              <button
                className="rounded bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)]"
                onClick={() => void mergeBlocks(checkedIds).then(() => clearChecked())}
              >
                合并 {checkedIds.length}
              </button>
            )}
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => void insertImage()}
              title="插入本地图片"
            >
              图片
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => void insertAudio()}
              title="插入本地音频（mp3/wav…）"
            >
              音频
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => void insertVideo()}
              title="插入本地视频（mp4/webm…）"
            >
              视频
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => void insertTemplate("table")}
              title="在当前块下方插入表格"
            >
              表格
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => void addDivider()}
              title="在当前块下方插入分隔线"
            >
              分隔线
            </button>
            <button
              className={`rounded px-2 py-1.5 text-xs transition ${
                preview
                  ? "bg-[var(--active)] text-[var(--head)]"
                  : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--head)]"
              }`}
              onClick={() => setPreview(!preview)}
              title="按 Markdown 渲染预览（导出效果一致）"
            >
              {preview ? "编辑" : "预览"}
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs font-medium text-[var(--accent)] transition hover:bg-[var(--hover)]"
              onClick={() => setShowAiSettings(true)}
              title="配置 AI（Base URL / API Key / 模型）与导入导出"
            >
              ✦ AI
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs font-medium text-[var(--accent)] transition hover:bg-[var(--hover)]"
              onClick={() => void platformApi.openUrl("https://gooli.fun").catch((e) => showError(String(e)))}
              title="访问官网 gooli.fun"
            >
              🌐 官网
            </button>
            <button
              className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => setShowPreferences(true)}
              title="设置：原料是否跨会话保留"
            >
              ⚙ 设置
            </button>
          </div>
          <span className="mx-1 h-4 w-px bg-[var(--line)]" />
          {/* 布局设置入口 */}
          <div className="relative">
            <button
              className={`rounded px-2.5 py-1.5 text-xs transition ${
                showLayout
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--muted)] hover:bg-[var(--hover)]"
              }`}
              onClick={() => setShowLayout((v) => !v)}
              title="布局与配色"
            >
              布局 ▾
            </button>
            {showLayout && (
              <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 shadow-xl">
                <ThemePicker />
                <div className="my-3 border-t border-[var(--line-soft)]" />
                <div className="mb-2 text-[11px] font-semibold text-[var(--muted)]">顶栏显示名</div>
                <input
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="mb-3 w-full rounded border border-[var(--line)] bg-[var(--input)] px-2 py-1 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  placeholder={APP_NAME}
                />
                <div className="my-3 border-t border-[var(--line-soft)]" />
                <div className="mb-2 text-[11px] font-semibold text-[var(--muted)]">
                  左侧原料栏宽度
                </div>
                <div className="mb-3 flex items-center gap-2">
                  <input
                    type="range"
                    min={160}
                    max={720}
                    step={10}
                    value={sidebarWidth}
                    onChange={(e) => setSidebarWidth(Number(e.target.value))}
                    className="h-1.5 w-full"
                  />
                  <span className="w-10 shrink-0 text-right text-[11px] text-[var(--dim)]">
                    {sidebarWidth}px
                  </span>
                </div>
                <div className="mb-2 text-[11px] font-semibold text-[var(--muted)]">编辑区宽度</div>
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
                      className={`rounded px-2 py-1.5 text-[11px] transition ${
                        editorWidth === opt.key
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-[var(--panel2)] text-[var(--muted)] hover:bg-[var(--hover)]"
                      }`}
                      onClick={() => setEditorWidth(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center justify-between rounded px-1 py-1">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">紧凑模式</span>
                  <input
                    type="checkbox"
                    checked={compact}
                    onChange={(e) => setCompact(e.target.checked)}
                    className="h-4 w-4"
                  />
                </label>
              </div>
            )}
          </div>
          {/* 低频操作收进「更多」，避免顶栏挤成一条 */}
          <div className="relative">
            <button
              className={`rounded px-2.5 py-1.5 text-xs transition ${
                showMore
                  ? "bg-[var(--active)] text-[var(--head)]"
                  : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--head)]"
              }`}
              onClick={() => setShowMore((v) => !v)}
              title="更多"
            >
              ⋯
            </button>
            {showMore && (
              <div className="absolute right-0 top-full z-30 mt-1 w-40 rounded-lg border border-[var(--line)] bg-[var(--panel)] py-1 shadow-xl">
                {currentPageId && (
                  <button
                    className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                    onClick={() => {
                      setShowMore(false);
                      void bridgeApi.copyPageToClipboard(currentPageId);
                    }}
                  >
                    复制全文
                  </button>
                )}
                {currentPageId && (
                  <button
                    className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                    onClick={() => {
                      setShowMore(false);
                      void copyRichText();
                    }}
                  >
                    复制富文本
                  </button>
                )}
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    setShowAiSettings(true);
                  }}
                >
                  ✦ AI 设置
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    setShowPreferences(true);
                  }}
                >
                  ⚙ 设置
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    void openHtml();
                  }}
                >
                  打开 HTML…
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    void exportAs("html");
                  }}
                >
                  导出当前页 HTML
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    void exportAllAsHtml();
                  }}
                  title="所有页面各导出为单独 HTML，并生成 index.html 索引"
                >
                  导出全部 HTML…
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    void exportAs("docx");
                  }}
                >
                  导出 Word (.docx)
                </button>
                <button
                  className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                  onClick={() => {
                    setShowMore(false);
                    void exportAs("slideshow");
                  }}
                  title="导出可编辑的幻灯片工具文件夹（reveal.js 离线，一块一张）"
                >
                  导出幻灯片工具…
                </button>
              </div>
            )}
          </div>
          <button
            className="rounded px-2.5 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
            onClick={() => void exportAs("docx")}
            title="导出标准 Word 文档（.docx）"
          >
            导出 Word
          </button>
          <button
            className="rounded bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)]"
            onClick={() => void exportAs("pdf")}
          >
            导出 PDF
          </button>
          <button
            className="rounded p-1.5 text-[var(--dim)] transition hover:bg-[var(--hover)] hover:text-[var(--text)]"
            onClick={() => void platformApi.quit()}
            title="退出"
          >
            ⏻
          </button>
        </div>
      </header>

      {/* 页面标签条：左边是文档标签，右边是"原料 / 文档"视图切换（PS 式的两层） */}
      <div
        className={`flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--line)] bg-[var(--panel)] ${
          compact ? "px-2 py-1" : "px-3 py-1.5"
        }`}
      >
        {pages.map((page) => {
          const active = page.id === currentPageId;
          return (
            <div
              key={page.id}
              className={`group flex shrink-0 items-center gap-1 rounded px-2.5 py-1 text-xs transition ${
                active
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--head)]"
              }`}
            >
              <button onClick={() => void selectPage(page.id)} className="max-w-40 truncate">
                {page.title}
              </button>
              <button
                className={`text-[11px] transition ${
                  active ? "opacity-70 hover:opacity-100" : "text-[var(--dim)] hover:text-[var(--head)]"
                }`}
                onClick={() => {
                  const next = window.prompt("重命名页面", page.title);
                  if (next) void renamePage(page.id, next);
                }}
                title="重命名"
              >
                ✎
              </button>
              <button
                className={`text-[11px] transition ${
                  active ? "opacity-70 hover:opacity-100" : "text-[var(--dim)] hover:text-[var(--danger)]"
                }`}
                onClick={() => void deletePage(page.id)}
                title="删除"
              >
                ×
              </button>
            </div>
          );
        })}
        <button
          className="shrink-0 rounded px-2 py-1 text-xs text-[var(--dim)] transition hover:bg-[var(--hover)] hover:text-[var(--text)]"
          onClick={() => void newPage()}
          title="新建页面"
        >
          + 新页面
        </button>

        {/* 文字层 / 图层的相对位置：谁也不压谁 */}
        <button
          onClick={() => {
            // 全局开关：一次改所有图文块，并清掉各块自己的手动设置
            setLayerOrder(layerOrder === "textFirst" ? "imageFirst" : "textFirst");
            clearLayerOrders();
          }}
          className="ml-auto shrink-0 rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          title="图文块里文字与图片的上下关系（图层概念，互不遮挡）"
        >
          {layerOrder === "textFirst" ? "文字在上" : "图片在上"}
        </button>
      </div>

      {/* 主体：可调宽原料流 + 拖动条 + 编辑器 */}
      <div className="flex min-h-0 flex-1">
        <RawStream
          onPick={(item) => void handlePick(item)}
          onInsertAll={(ids) => void handleInsertAll(ids)}
          width={sidebarWidth}
          compact={compact}
          usedIds={usedIds}
          onTogglePin={(item) => void togglePin(item)}
        />
        {/* 拖动分隔线 */}
        <div
          className="w-1.5 shrink-0 cursor-col-resize bg-[var(--line-soft)] transition hover:bg-[var(--accent)]"
          onMouseDown={startDrag}
          title="拖动调整左侧宽度"
        />
        <ComposerCanvas embedded compact={compact} editorWidth={editorWidth} layerOrder={layerOrder} />
      </div>
      <AiSettingsDialog open={showAiSettings} onClose={() => setShowAiSettings(false)} />
      <PreferencesDialog open={showPreferences} onClose={() => setShowPreferences(false)} />
      <NotesSearchDialog open={showNotesSearch} onClose={() => setShowNotesSearch(false)} />
    </div>
  );
}

export default function Router() {
  // 单窗口：不再按窗口标签分流，永远渲染同一个编辑器。
  return <Workspace />;
}
