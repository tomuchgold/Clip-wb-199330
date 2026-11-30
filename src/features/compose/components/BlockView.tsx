import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "../../../shared/lib/cn";
import { useComposeStore } from "../store";
import type { Block } from "../types";
import DividerBlock from "./DividerBlock";
import ImageBlock from "./ImageBlock";
import TextBlock from "./TextBlock";

export default function BlockView({
  block,
  checked,
  onToggleCheck,
  onNewBlock,
  onMoveFocus,
  onPaste,
}: {
  block: Block;
  checked: boolean;
  onToggleCheck: (id: number) => void;
  onNewBlock?: (id: number) => void;
  onMoveFocus?: (id: number, dir: -1 | 1) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });
  const updateText = useComposeStore((s) => s.updateText);
  const deleteBlock = useComposeStore((s) => s.deleteBlock);
  const refreshBlocks = useComposeStore((s) => s.refreshBlocks);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative rounded-lg border px-3 py-2",
        checked
          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
          : "border-transparent hover:border-[var(--line)] hover:bg-[var(--panel2)]",
        isDragging && "z-10 border-[var(--accent)] bg-[var(--panel)] shadow-lg",
      )}
    >
      <div className="mb-1 flex items-center justify-between gap-2 opacity-40 group-hover:opacity-100">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => onToggleCheck(block.id)}
            className="h-3.5 w-3.5"
            title="勾选以合并"
          />
          <button
            className="cursor-grab text-sm text-[var(--dim)] hover:text-[var(--muted)]"
            {...attributes}
            {...listeners}
            aria-label="拖拽排序"
          >
            ⋮⋮ {block.type}
          </button>
        </div>
        <button
          className="text-sm text-[var(--danger)] opacity-70 transition hover:opacity-100"
          onClick={() => void deleteBlock(block.id)}
          aria-label="删除块"
        >
          删除
        </button>
      </div>
      {block.type === "text" && (
        <>
          <TextBlock
            blockId={block.id}
            text={block.contentText}
            onCommit={(value) => void updateText(block.id, value)}
            onNewBlock={() => onNewBlock?.(block.id)}
            onMoveFocus={(dir) => onMoveFocus?.(block.id, dir)}
            onDeleteEmpty={() => void deleteBlock(block.id)}
            onPaste={onPaste}
          />
          {block.imagePath && (
            <div className="mt-2">
              <ImageBlock
                path={block.imagePath}
                blockId={block.id}
                onCropped={() => void refreshBlocks(block.pageId)}
              />
            </div>
          )}
        </>
      )}
      {block.type === "image" && (
        <ImageBlock
          path={block.imagePath}
          blockId={block.id}
          onCropped={() => void refreshBlocks(block.pageId)}
        />
      )}
      {block.type === "divider" && <DividerBlock />}
    </div>
  );
}
