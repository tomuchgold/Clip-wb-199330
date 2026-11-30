import Button from "../../../shared/ui/Button";
import { useLibraryStore } from "../store";
import type { ItemKind } from "../types";

export default function SearchBar() {
  const { query, setQuery } = useLibraryStore();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={query.text ?? ""}
        onChange={(e) => void setQuery({ text: e.target.value })}
        placeholder="搜索素材内容或来源…"
        className="w-64 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
      />
      <select
        value={query.kind ?? ""}
        onChange={(e) => void setQuery({ kind: (e.target.value || null) as ItemKind | null })}
        className="rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5 text-sm"
      >
        <option value="">全部类型</option>
        <option value="text">文本</option>
        <option value="html">HTML</option>
        <option value="image">图片</option>
      </select>
      <label className="flex items-center gap-1 text-sm text-[var(--muted)]">
        <input
          type="checkbox"
          checked={query.pinnedOnly ?? false}
          onChange={(e) => void setQuery({ pinnedOnly: e.target.checked })}
        />
        仅置顶
      </label>
      <Button onClick={() => void setQuery({ text: "", kind: null, pinnedOnly: false })}>
        重置
      </Button>
    </div>
  );
}
