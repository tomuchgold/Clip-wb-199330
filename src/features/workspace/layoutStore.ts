import { create } from "zustand";

/**
 * 布局偏好：左侧宽度、紧凑模式、编辑区宽度、顶栏显示名。
 * 持久化到 localStorage（纯前端偏好，不占用业务数据库）。
 */
const KEY = "clip199.layout";
const DEFAULT_WIDTH = 256;
const MIN_WIDTH = 160;
const MAX_WIDTH = 720;
const DEFAULT_NAME = "clip19933027884";

/** 编辑区宽度档位：narrow 适中阅读宽度 / wide 宽 / full 铺满窗口 */
export type EditorWidth = "narrow" | "wide" | "full";

/**
 * 图文块里文字与图片的上下关系（PS 里两个独立图层，谁都不压谁）：
 * textFirst = 文字层在上、图片层在下；imageFirst = 反过来。
 */
export type LayerOrder = "textFirst" | "imageFirst";

type LayoutStore = {
  sidebarWidth: number;
  compact: boolean;
  editorWidth: EditorWidth;
  /** 顶栏显示名，用户可自己改（比如改成"老王的工作台"） */
  appName: string;
  layerOrder: LayerOrder;
  setSidebarWidth: (width: number) => void;
  setCompact: (compact: boolean) => void;
  setEditorWidth: (w: EditorWidth) => void;
  setAppName: (name: string) => void;
  setLayerOrder: (order: LayerOrder) => void;
};

function clampWidth(w: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w)));
}

type Persisted = {
  sidebarWidth: number;
  compact: boolean;
  editorWidth: EditorWidth;
  appName: string;
  layerOrder: LayerOrder;
};

function load(): Persisted {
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
        appName: typeof parsed.appName === "string" && parsed.appName.trim() ? parsed.appName : DEFAULT_NAME,
        layerOrder: parsed.layerOrder === "imageFirst" ? "imageFirst" : "textFirst",
      };
    }
  } catch {
    // 忽略损坏数据
  }
  // 默认铺满，避免"编辑区太窄"
  return {
    sidebarWidth: DEFAULT_WIDTH,
    compact: false,
    editorWidth: "full",
    appName: DEFAULT_NAME,
    layerOrder: "textFirst",
  };
}

function persist(state: Persisted) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 忽略写入失败
  }
}

function snapshot(s: LayoutStore): Persisted {
  return {
    sidebarWidth: s.sidebarWidth,
    compact: s.compact,
    editorWidth: s.editorWidth,
    appName: s.appName,
    layerOrder: s.layerOrder,
  };
}

export const useLayoutStore = create<LayoutStore>((set, get) => ({
  ...load(),
  setSidebarWidth: (width) => {
    set({ sidebarWidth: clampWidth(width) });
    persist(snapshot(get()));
  },
  setCompact: (compact) => {
    set({ compact });
    persist(snapshot(get()));
  },
  setEditorWidth: (editorWidth) => {
    set({ editorWidth });
    persist(snapshot(get()));
  },
  setAppName: (name) => {
    const trimmed = name.trim().slice(0, 32);
    set({ appName: trimmed || DEFAULT_NAME });
    persist(snapshot(get()));
  },
  setLayerOrder: (layerOrder) => {
    set({ layerOrder });
    persist(snapshot(get()));
  },
}));

export { DEFAULT_NAME };
