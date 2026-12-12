import { convertFileSrc } from "@tauri-apps/api/core";
import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
} from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { subscribe, EVENTS } from "../../app/events";
import { captureApi } from "../capture/api";
import type { ClipboardCapturedPayload } from "../capture/types";
import { libraryApi } from "../library/api";
import type { LibraryItem } from "../library/types";
import { platformApi } from "../platform/api";

const LIMIT = 40;
const DOCK_KEY = "clip199.monitor.dock";
type DockSide = "left" | "right" | null;

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toMillis(ts: number): number {
  if (!Number.isFinite(ts) || ts <= 0) return Date.now();
  return ts < 100_000_000_000 ? ts * 1000 : ts;
}

function timeOf(ts: number): string {
  const d = new Date(toMillis(ts));
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function iconOf(item: LibraryItem): string {
  if (item.imagePath) return "🖼";
  if (item.kind === "html") return "🌐";
  return "📄";
}

function previewOf(item: LibraryItem): string {
  if (item.imagePath) return "图片";
  const text = (item.contentText || item.contentHtml || "").replace(/\s+/g, " ").trim();
  return text || "（空内容）";
}

/**
 * 原料监视小窗：常驻置顶、可拖动、可贴边悬停弹出的窄竖条。
 * 把"刚刚复制成功了什么"实时呈现在眼前，并允许拖到主窗口编辑区、单条删除。
 */
export default function MonitorWindow() {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [ontop, setOntop] = useState(true);
  const [flashIds, setFlashIds] = useState<Set<number>>(new Set());
  const [dock, setDock] = useState<DockSide>(() => {
    try {
      const v = localStorage.getItem(DOCK_KEY);
      return v === "left" || v === "right" ? v : null;
    } catch {
      return null;
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const flashTimers = useRef<number[]>([]);
  const leaveTimer = useRef<number | null>(null);

  const refreshStatus = () => {
    void captureApi
      .status()
      .then((s) => {
        setRunning(s.running);
        setPaused(s.paused);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    void libraryApi
      .list({ limit: LIMIT })
      .then(setItems)
      .catch(() => undefined);
    refreshStatus();

    let offCaptured: (() => void) | undefined;
    let offState: (() => void) | undefined;
    let offLibrary: (() => void) | undefined;

    void subscribe<ClipboardCapturedPayload>(EVENTS.clipboardCaptured, (p) => {
      if (p.duplicate) return;
      setItems((prev) =>
        prev.some((i) => i.id === p.item.id) ? prev : [p.item, ...prev].slice(0, LIMIT),
      );
      setFlashIds((prev) => new Set(prev).add(p.item.id));
      const t = window.setTimeout(() => {
        setFlashIds((prev) => {
          const next = new Set(prev);
          next.delete(p.item.id);
          return next;
        });
      }, 1600);
      flashTimers.current.push(t);
      refreshStatus();
    }).then((fn) => {
      offCaptured = fn;
    });

    void subscribe<void>(EVENTS.captureStateChanged, refreshStatus).then((fn) => {
      offState = fn;
    });

    void subscribe<void>(EVENTS.libraryChanged, () => {
      void libraryApi
        .list({ limit: LIMIT })
        .then(setItems)
        .catch(() => undefined);
    }).then((fn) => {
      offLibrary = fn;
    });

    return () => {
      offCaptured?.();
      offState?.();
      offLibrary?.();
      flashTimers.current.forEach((t) => window.clearTimeout(t));
      flashTimers.current = [];
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    };
  }, []);

  // 贴边 / 悬停弹出：根据 dock + collapsed 计算并应用窗口位置（物理像素）
  useEffect(() => {
    let cancelled = false;
    const place = async () => {
      if (!dock) return;
      try {
        const win = getCurrentWindow();
        const monitor = await currentMonitor();
        if (!monitor || cancelled) return;
        const size = await win.outerSize();
        const pos = await win.outerPosition();
        const area = monitor.workArea;
        const scale = monitor.scaleFactor || 1;
        const peek = Math.round(24 * scale);
        let x: number;
        if (collapsed) {
          x =
            dock === "right"
              ? area.position.x + area.size.width - peek
              : area.position.x - (size.width - peek);
        } else {
          x =
            dock === "right"
              ? area.position.x + area.size.width - size.width
              : area.position.x;
        }
        const y = Math.max(
          area.position.y,
          Math.min(pos.y, area.position.y + area.size.height - size.height),
        );
        await win.setPosition(new PhysicalPosition(Math.round(x), Math.round(y)));
      } catch {
        // 非 Tauri 预览环境忽略
      }
    };
    void place();
    return () => {
      cancelled = true;
    };
  }, [dock, collapsed]);

  const onEnter = () => {
    if (leaveTimer.current) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
    if (dock && collapsed) setCollapsed(false);
  };

  const onLeave = () => {
    if (!dock || collapsed) return;
    leaveTimer.current = window.setTimeout(() => setCollapsed(true), 600);
  };

  const cycleDock = () => {
    setDock((prev) => {
      const next: DockSide = prev === null ? "right" : prev === "right" ? "left" : null;
      try {
        if (next) localStorage.setItem(DOCK_KEY, next);
        else localStorage.removeItem(DOCK_KEY);
      } catch {
        // ignore
      }
      // 切换贴边时先展开，避免窗口停在屏外找不到
      setCollapsed(false);
      return next;
    });
  };

  const toggleOntop = () => {
    void platformApi
      .toggleMonitorOntop()
      .then((v) => setOntop(v))
      .catch(() => undefined);
  };

  const removeOne = (id: number) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    void libraryApi.remove(id).catch(() => undefined);
  };

  return (
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] text-[var(--text)] shadow-lg"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      {/* 收起时贴在屏幕内的把手：贴右露左边，贴左露右边 */}
      {dock && collapsed && (
        <div
          onClick={() => setCollapsed(false)}
          className={`absolute inset-y-0 z-50 flex w-[24px] cursor-pointer items-center justify-center bg-[var(--panel2)] ${
            dock === "right" ? "left-0 border-r" : "right-0 border-l"
          } border-[var(--line)]`}
          title="鼠标移到这里展开原料监视"
        >
          <span
            className="text-[10px] font-semibold tracking-widest text-[var(--accent)]"
            style={{ writingMode: "vertical-rl" }}
          >
            原料监视 ›
          </span>
        </div>
      )}

      {/* 拖动标题栏：整条区域可拖拽，右侧按钮不参与拖动 */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--line)] bg-[var(--panel2)] px-2 py-1.5">
        <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="text-[11px]">📋</span>
          <span className="truncate text-[11px] font-semibold text-[var(--head)]">原料监视</span>
          <span
            title={running ? (paused ? "捕获已暂停" : "正在捕获") : "捕获未开启"}
            className={`ml-0.5 h-2 w-2 shrink-0 rounded-full ${
              running && !paused
                ? "bg-[var(--green)]"
                : running && paused
                  ? "bg-[var(--gold)]"
                  : "bg-[var(--dim)]"
            }`}
          />
        </div>
        <button
          onClick={cycleDock}
          title={
            dock === null
              ? "贴边：点击吸附到屏幕右边缘（悬停自动弹出）"
              : dock === "right"
                ? "当前贴右：点击改为贴左"
                : "当前贴左：点击取消贴边"
          }
          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none transition hover:bg-[var(--hover)] ${
            dock ? "text-[var(--accent)]" : "text-[var(--dim)]"
          }`}
        >
          {dock === null ? "📎" : dock === "right" ? "◧" : "◨"}
        </button>
        <button
          onClick={toggleOntop}
          title={ontop ? "当前：永久置顶（点此取消）" : "当前：不置顶（点此置顶）"}
          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none transition hover:bg-[var(--hover)] ${
            ontop ? "text-[var(--accent)]" : "text-[var(--dim)]"
          }`}
        >
          {ontop ? "📌" : "📍"}
        </button>
        <button
          onClick={() => void platformApi.hideMonitor().catch(() => undefined)}
          title="隐藏监视窗（不会退出，可从主菜单再次打开）"
          className="shrink-0 rounded px-1.5 py-0.5 text-sm leading-none text-[var(--muted)] transition hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
        >
          ×
        </button>
      </div>

      {/* 列表 */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
        {items.length === 0 ? (
          <p className="px-1 py-8 text-center text-[11px] leading-5 text-[var(--dim)]">
            复制任意文字或图片
            <br />
            会实时出现在这里
          </p>
        ) : (
          items.map((item) => {
            const isImage = Boolean(item.imagePath);
            const flashing = flashIds.has(item.id);
            return (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-clip199-item", String(item.id));
                  e.dataTransfer.effectAllowed = "copy";
                  // 跨窗口拖拽：在 Rust 侧登记原料 id，主窗口 drop 时取用
                  void libraryApi.dragBegin(item.id).catch(() => undefined);
                }}
                onDragEnd={() => void libraryApi.dragCancel().catch(() => undefined)}
                className={`group flex items-center gap-1.5 rounded-md border border-l-2 px-1.5 py-1 transition-colors ${
                  flashing ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"
                }`}
                style={{ borderLeftColor: flashing ? undefined : "var(--accent)" }}
                title={`${previewOf(item)}\n拖到主窗口编辑区可插入`}
              >
                {isImage ? (
                  <img
                    src={convertFileSrc(item.imagePath!)}
                    alt="剪贴板图片"
                    draggable={false}
                    className="h-8 w-8 shrink-0 rounded border border-[var(--line-soft)] bg-[var(--panel2)] object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-[var(--panel2)] text-base">
                    {iconOf(item)}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="shrink-0 font-mono text-[9px] text-[var(--dim)]">
                      {timeOf(item.capturedAt)}
                    </span>
                    {flashing && (
                      <span className="shrink-0 text-[9px] font-medium text-[var(--green)]">新</span>
                    )}
                  </div>
                  <p className="truncate text-[11px] leading-4 text-[var(--text)]">{previewOf(item)}</p>
                </div>
                <button
                  onClick={() => removeOne(item.id)}
                  title="删除这条原料"
                  className="shrink-0 rounded px-1 py-0.5 text-sm leading-none text-[var(--dim)] opacity-40 transition hover:bg-[var(--danger-bg)] hover:text-[var(--danger)] group-hover:opacity-100"
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="shrink-0 border-t border-[var(--line)] px-2 py-1 text-center text-[10px] text-[var(--dim)]">
        共 {items.length} 条 · 拖动插入 · 悬停贴边
      </div>
    </div>
  );
}
