export default function EmptyState({
  text,
  onClick,
  hint,
}: {
  text: string;
  /** 传入即渲染为可点击卡片（空页面直接开写） */
  onClick?: () => void;
  hint?: string;
}) {
  if (!onClick) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-[var(--line)] px-4 text-center text-sm text-[var(--dim)]">
        {text}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className="flex h-40 w-full cursor-text flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--line)] bg-[var(--input)]/40 px-4 text-center text-sm text-[var(--dim)] transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--text)]"
    >
      <span>{text}</span>
      {hint && <span className="text-xs opacity-70">{hint}</span>}
    </button>
  );
}
