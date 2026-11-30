import { create } from "zustand";

/**
 * 布局偏好：左侧宽度、紧凑模式、编辑区宽度。
 * 持久化到 localStorage（纯前端偏好，不占用业务数据库）。
 */
const KEY = "clip199.layout";
const DEFAULT_WIDTH = 256;
const MIN_WIDTH = 160;
const MAX_WIDTH = 720;

/** 编辑区宽度档位：narrow 适中阅读宽度 / wide 宽 / full 铺满窗口 */
export type EditorWidth = "narrow" | "wide" | "full";

type LayoutStore = {
  sidebarWidth: number;
  compact: boolean;
  editorWidth: EditorWidth;
  setSidebarWidth: (width: number) => void;
  setCompact: (compact: boolean) => void;
  setEditorWidth: (w: EditorWidth) => void;
};

function clampWidth(w: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w)));
}

function load(): { sidebarWidth: number; compact: boolean; editorWidth: EditorWidth } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const ew: EditorWidth =
        parsed.editorWidth === "narrow" || parsed.editorWidth === "wide" || parsed.editorWidth === "full"
          ? parsed.editorWidth
          : "full";
      return {
        sidebarWidth: clampWidth(Number(parsed.sidebarWidth) || DEFAULT_WIDTH),
        compact: Boolean(parsed.compact),
        editorWidth: ew,
      };
    }
  } catch {
    // 忽略损坏数据
  }
  // 默认铺满，避免"编辑区太窄"
  return { sidebarWidth: DEFAULT_WIDTH, compact: false, editorWidth: "full" };
}

function persist(state: { sidebarWidth: number; compact: boolean; editorWidth: EditorWidth }) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 忽略写入失败
  }
}

export const useLayoutStore = create<LayoutStore>((set, get) => ({
  ...load(),
  setSidebarWidth: (width) => {
    const value = clampWidth(width);
    set({ sidebarWidth: value });
    persist({ sidebarWidth: value, compact: get().compact, editorWidth: get().editorWidth });
  },
  setCompact: (compact) => {
    set({ compact });
    persist({ sidebarWidth: get().sidebarWidth, compact, editorWidth: get().editorWidth });
  },
  setEditorWidth: (editorWidth) => {
    set({ editorWidth });
    persist({ sidebarWidth: get().sidebarWidth, compact: get().compact, editorWidth });
  },
}));
