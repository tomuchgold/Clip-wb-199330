import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { convertFileSrc } from "@tauri-apps/api/core";
import { cn } from "../../../shared/lib/cn";
import { useComposeStore } from "../store";
import type { Block } from "../types";
import DividerBlock from "./DividerBlock";
import ImageBlock from "./ImageBlock";
import TextBlock from "./TextBlock";

/** 音频块复用图片块的存储位，靠扩展名分流渲染。 */
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|flac|aac)$/i;

function AudioBlock({ path, onRemove }: { path: string; onRemove: () => void }) {
  const name = path.split("/").pop() ?? "音频";
  return (
    <div className="space-y-1.5">
      <audio controls src={convertFileSrc(path)} className="w-full" />
      <div className="flex items-center gap-2 text-[11px] text-[var(--dim)]">
        <span className="truncate" title={name}>
          ♪ {name}
        </span>
        <button
          onClick={onRemove}
          className="ml-auto rounded px-1.5 py-0.5 text-[var(--danger)] opacity-60 transition hover:opacity-100"
        >
          移除
        </button>
      </div>
    </div>
  );
}

export default function BlockView({
  block,
  onNewBlock,
  onMoveFocus,
  onFocusBlock,
}: {
  block: Block;
  onNewBlock?: (id: number) => void;
  onMoveFocus?: (id: number, dir: -1 | 1) => void;
  onFocusBlock?: (id: number | null) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });
  const updateText = useComposeStore((s) => s.updateText);
  const deleteBlock = useComposeStore((s) => s.deleteBlock);
  const refreshBlocks = useComposeStore((s) => s.refreshBlocks);
  const checkedIds = useComposeStore((s) => s.checkedIds);
  const toggleChecked = useComposeStore((s) => s.toggleChecked);

  const checked = checkedIds.includes(block.id);
  const isAudio = block.imagePath ? AUDIO_EXT.test(block.imagePath) : false;
  const label =
    block.type === "text" ? "文字" : block.type === "image" ? (isAudio ? "音频" : "图片") : "分隔线";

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
      onFocusCapture={() => onFocusBlock?.(block.id)}
      onMouseDown={() => onFocusBlock?.(block.id)}
    >
      <div className="mb-1 flex items-center justify-between gap-2 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggleChecked(block.id)}
            className="h-3.5 w-3.5"
            title="勾选后可在顶栏合并"
          />
          <button
            className="cursor-grab text-[11px] text-[var(--dim)] hover:text-[var(--muted)]"
            {...attributes}
            {...listeners}
            aria-label="拖拽排序"
          >
            ⋮⋮ {label}
          </button>
        </div>
        <button
          className="text-[11px] text-[var(--danger)] opacity-60 transition hover:opacity-100"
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
          />
          {/* 图文块：文字在上、图片在下（先读字，再看图） */}
          {block.imagePath &&
            (isAudio ? (
              <div className="mt-2">
                <AudioBlock path={block.imagePath} onRemove={() => void deleteBlock(block.id)} />
              </div>
            ) : (
              <div className="mt-2">
                <ImageBlock
                  path={block.imagePath}
                  blockId={block.id}
                  onCropped={() => void refreshBlocks(block.pageId)}
                />
              </div>
            ))}
        </>
      )}

      {block.type === "image" &&
        (isAudio ? (
          <AudioBlock path={block.imagePath ?? ""} onRemove={() => void deleteBlock(block.id)} />
        ) : (
          <ImageBlock
            path={block.imagePath}
            blockId={block.id}
            onCropped={() => void refreshBlocks(block.pageId)}
          />
        ))}

      {block.type === "divider" && <DividerBlock />}
    </div>
  );
}
