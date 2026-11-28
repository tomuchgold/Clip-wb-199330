import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "../../../shared/lib/cn";
import { useComposeStore } from "../store";
import type { Block } from "../types";
import DividerBlock from "./DividerBlock";
import ImageBlock from "./ImageBlock";
import TextBlock from "./TextBlock";

export default function BlockView({ block }: { block: Block }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });
  const updateText = useComposeStore((s) => s.updateText);
  const deleteBlock = useComposeStore((s) => s.deleteBlock);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative rounded-lg border border-transparent px-3 py-2 hover:border-slate-200 hover:bg-white",
        isDragging && "z-10 border-sky-300 bg-white shadow-lg",
      )}
    >
      <div className="mb-1 flex items-center justify-between opacity-40 group-hover:opacity-100">
        <button
          className="cursor-grab text-sm text-slate-500"
          {...attributes}
          {...listeners}
          aria-label="拖拽排序"
        >
          ⋮⋮ {block.type}
        </button>
        <button
          className="text-sm text-red-500"
          onClick={() => void deleteBlock(block.id)}
          aria-label="删除块"
        >
          删除
        </button>
      </div>
      {block.type === "text" && (
        <TextBlock
          text={block.contentText}
          onCommit={(value) => void updateText(block.id, value)}
        />
      )}
      {block.type === "image" && <ImageBlock path={block.imagePath} />}
      {block.type === "divider" && <DividerBlock />}
    </div>
  );
}
