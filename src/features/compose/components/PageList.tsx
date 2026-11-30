import { useState } from "react";
import Button from "../../../shared/ui/Button";
import { useComposeStore } from "../store";

export default function PageList() {
  const { pages, currentPageId, loadPages, selectPage, createPage, renamePage, deletePage } =
    useComposeStore();
  const [title, setTitle] = useState("");

  return (
    <aside className="flex w-56 shrink-0 flex-col gap-3 border-r border-[var(--line)] bg-[var(--panel)] p-4">
      <h2 className="text-sm font-semibold text-[var(--head)]">页面</h2>
      <div className="flex gap-1">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="新页面标题"
          className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--input)] px-2 py-1 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
        <Button
          variant="primary"
          onClick={() => {
            void createPage(title);
            setTitle("");
          }}
        >
          +
        </Button>
      </div>
      <div className="flex flex-1 flex-col gap-1 overflow-y-auto">
        {pages.map((page) => (
          <div
            key={page.id}
            className={`flex items-center justify-between rounded px-2 py-1.5 text-sm ${
              page.id === currentPageId
                ? "bg-[var(--accent-soft)] text-[var(--head)]"
                : "text-[var(--muted)]"
            }`}
          >
            <button className="min-w-0 flex-1 truncate text-left" onClick={() => void selectPage(page.id)}>
              {page.title}
            </button>
            <button
              className="ml-1 text-xs text-[var(--dim)] transition hover:text-[var(--accent)]"
              onClick={() => {
                const next = window.prompt("重命名页面", page.title);
                if (next) void renamePage(page.id, next);
              }}
            >
              改
            </button>
            <button
              className="ml-1 text-xs text-[var(--dim)] transition hover:text-[var(--danger)]"
              onClick={() => void deletePage(page.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <Button onClick={() => void loadPages()}>刷新</Button>
    </aside>
  );
}
