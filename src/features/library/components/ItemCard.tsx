import { convertFileSrc } from "@tauri-apps/api/core";
import { formatBytes, formatTime } from "../../../shared/lib/format";
import Button from "../../../shared/ui/Button";
import { useLibraryStore } from "../store";
import type { LibraryItem } from "../types";

export default function ItemCard({
  item,
  onInsert,
}: {
  item: LibraryItem;
  onInsert: (item: LibraryItem) => void;
}) {
  const { pin, remove } = useLibraryStore();
  const preview =
    item.contentText?.slice(0, 160) ?? item.contentHtml?.slice(0, 160) ?? "";

  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between text-xs text-[var(--dim)]">
        <span>
          {formatTime(item.capturedAt)} · {item.kind} · {formatBytes(item.byteSize)}
        </span>
        <span>{item.isPinned ? "已置顶" : ""}</span>
      </div>
      {item.kind === "image" && item.imagePath ? (
        <img
          src={convertFileSrc(item.imagePath)}
          alt="剪贴板图片"
          className="mb-3 max-h-52 w-full rounded-md object-contain bg-[var(--panel2)]"
        />
      ) : (
        <p className="mb-3 whitespace-pre-wrap text-sm text-[var(--text)]">{preview}</p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => onInsert(item)}>
          插入页面
        </Button>
        <Button onClick={() => void pin(item.id, !item.isPinned)}>
          {item.isPinned ? "取消置顶" : "置顶"}
        </Button>
        <Button variant="danger" onClick={() => void remove(item.id)}>
          删除
        </Button>
      </div>
    </div>
  );
}
