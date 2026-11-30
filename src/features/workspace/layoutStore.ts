import { create } from "zustand";

/**
 * 布局偏好：左侧宽度与紧凑模式。
 * 持久化到 localStorage（纯前端偏好，不占用业务数据库）。
 */
const KEY = "clip199.layout";
const DEFAULT_WIDTH = 256;
const MIN_WIDTH = 180;
const MAX_WIDTH = 480;

type LayoutStore = {
  sidebarWidth: number;
  compact: boolean;
  setSidebarWidth: (width: number) => void;
  setCompact: (compact: boolean) => void;
};

function load(): { sidebarWidth: number; compact: boolean } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        sidebarWidth: clampWidth(Number(parsed.sidebarWidth) || DEFAULT_WIDTH),
        compact: Boolean(parsed.compact),
      };
    }
  } catch {
    // 忽略损坏数据
  }
  return { sidebarWidth: DEFAULT_WIDTH, compact: false };
}

function clampWidth(w: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w)));
}

function persist(state: { sidebarWidth: number; compact: boolean }) {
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
    persist({ sidebarWidth: value, compact: get().compact });
  },
  setCompact: (compact) => {
    set({ compact });
    persist({ sidebarWidth: get().sidebarWidth, compact });
  },
}));
