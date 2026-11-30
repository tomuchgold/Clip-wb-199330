import { THEMES, useThemeStore, type ThemeKey } from "./theme";

/**
 * 主题切换：只列名字和色点，选中的高亮。
 * 放在「布局 ▾」面板里，和布局偏好归到一处。
 */
export default function ThemePicker() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <div>
      <div className="mb-2 text-[11px] font-semibold text-[var(--muted)]">配色主题</div>
      <div className="grid grid-cols-2 gap-1">
        {(Object.keys(THEMES) as ThemeKey[]).map((key) => {
          const t = THEMES[key];
          const active = theme === key;
          return (
            <button
              key={key}
              onClick={() => setTheme(key)}
              title={t.hint}
              className={`flex items-center gap-1.5 rounded border px-2 py-1.5 text-[11px] transition ${
                active
                  ? "border-[var(--accent)] bg-[var(--pill-bg)] text-[var(--pill-text)]"
                  : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--hover)]"
              }`}
            >
              <span
                className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                style={{ background: t.swatch }}
              />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
