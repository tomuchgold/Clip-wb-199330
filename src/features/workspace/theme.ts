import { create } from "zustand";

/**
 * 配色主题：换 CSS 变量，不改任何业务结构。
 * 主题定义在 src/styles/index.css 的 [data-theme="..."] 块里，这里只负责切换 + 记忆。
 */
export type ThemeKey = "dark" | "light" | "runoob" | "paper";

export const THEMES: Record<ThemeKey, { label: string; hint: string; swatch: string }> = {
  paper: { label: "护眼米黄", hint: "米黄纸感，低亮暖调，最接近纸质书", swatch: "#f6efe2" },
  dark: { label: "暗夜红", hint: "深底浅字，夜里盯屏不刺眼", swatch: "#ff2442" },
  light: { label: "浅色", hint: "白底灰面，最通用的清爽版", swatch: "#e0303f" },
  runoob: { label: "青苹果", hint: "白底绿点，清爽轻快", swatch: "#4caf50" },
};

const KEY = "clip199.theme";

function load(): ThemeKey {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw && raw in THEMES) return raw as ThemeKey;
  } catch {
    // 忽略
  }
  return "paper";
}

function apply(theme: ThemeKey) {
  const html = document.documentElement;
  html.setAttribute("data-theme", theme);
  // 让原生控件（滚动条、复选框、输入光标）跟随明暗
  html.style.colorScheme = theme === "dark" ? "dark" : "light";
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // 忽略
  }
}

type ThemeStore = {
  theme: ThemeKey;
  setTheme: (theme: ThemeKey) => void;
};

export const useThemeStore = create<ThemeStore>((set) => ({
  theme: load(),
  setTheme: (theme) => {
    apply(theme);
    set({ theme });
  },
}));

/** 启动时同步一次，避免首帧闪白 */
export function initTheme() {
  apply(useThemeStore.getState().theme);
}
