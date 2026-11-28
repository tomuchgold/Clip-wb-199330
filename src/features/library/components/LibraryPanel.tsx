import EmptyState from "../../../shared/ui/EmptyState";
import { useLibraryEvents } from "../hooks/useLibraryEvents";
import { useLibraryStore } from "../store";
import type { LibraryItem } from "../types";
import ItemCard from "./ItemCard";
import PinBar from "./PinBar";
import SearchBar from "./SearchBar";

export default function LibraryPanel({
  onInsert,
}: {
  onInsert: (item: LibraryItem) => void;
}) {
  useLibraryEvents();
  const { items, loading } = useLibraryStore();

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4">
      <SearchBar />
      <PinBar />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {loading && items.length === 0 ? (
          <EmptyState text="加载中…" />
        ) : items.length === 0 ? (
          <EmptyState text="还没有素材，开启捕获后复制内容即可收集" />
        ) : (
          items.map((item) => (
            <ItemCard key={item.id} item={item} onInsert={onInsert} />
          ))
        )}
      </div>
    </section>
  );
}
