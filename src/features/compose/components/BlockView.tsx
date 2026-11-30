import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { cn } from "../../../shared/lib/cn";
import { layerClass, LAYER_LABEL, useBlockLayer } from "../blockLayer";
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
  index,
  layerOrder = "textFirst",
  setLayerOrder,
  onNewBlock,
  onMoveFocus,
  onFocusBlock,
}: {
  block: Block;
  /** 卡片序号，从 1 开始 */
  index: number;
  layerOrder?: "textFirst" | "imageFirst";
  setLayerOrder?: (order: "textFirst" | "imageFirst") => void;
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
  const layers = useBlockLayer((s) => s.layers);
  const cycleLayer = useBlockLayer((s) => s.cycle);

  const [source, setSource] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // 图文块内部：图片层单独可拖，可以把图拖到文字上面或下面
  const [mediaFirst, setMediaFirst] = useState(layerOrder === "imageFirst");

  useEffect(() => {
    setMediaFirst(layerOrder === "imageFirst");
  }, [layerOrder]);

  const checked = checkedIds.includes(block.id);
  const isAudio = block.imagePath ? AUDIO_EXT.test(block.imagePath) : false;
  const hasImage = Boolean(block.imagePath) && !isAudio;
  const label =
    block.type === "text" ? "文字" : block.type === "image" ? (isAudio ? "音频" : "图片") : "分隔线";

  // 图片层：自己是一个可拖动的子层，位置独立于文字层
  const mediaNode = block.imagePath ? (
    <MediaLayer
      id={`media-${block.id}`}
      first={mediaFirst}
      onLayoutChange={(first) => {
        // 单块手调之后，同时写进全局偏好，后续块保持一致
        if (first !== (layerOrder === "imageFirst")) {
          setLayerOrder?.(first ? "imageFirst" : "textFirst");
        }
      }}
    >
      {isAudio ? (
        <AudioBlock path={block.imagePath} onRemove={() => void deleteBlock(block.id)} />
      ) : (
        <ImageBlock
          path={block.imagePath}
          blockId={block.id}
          onCropped={() => void refreshBlocks(block.pageId)}
        />
      )}
    </MediaLayer>
  ) : null;

  const text = block.contentText ?? "";
  const longText = block.type === "text" && (text.split("\n").length > 5 || text.length > 260);
  const layer = layers[block.id] ?? "normal";

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative rounded-lg border px-3 py-2",
        checked
          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
          : "border-transparent hover:border-[var(--line)] hover:bg-[var(--panel2)]",
        // 图片卡片可以被抬到其他卡片上面，或被压到下面
        block.type === "image" || hasImage ? layerClass(layer) : "z-10",
        isDragging && "z-40 border-[var(--accent)] bg-[var(--panel)] shadow-lg",
      )}
      onFocusCapture={() => onFocusBlock?.(block.id)}
      onMouseDown={() => onFocusBlock?.(block.id)}
    >
      {/* 卡片抬头：序号 · 删除 · 拖拽 · 勾选 · 右侧工具 */}
      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
        <span
          className="min-w-5 shrink-0 rounded bg-[var(--panel2)] px-1 text-center font-mono text-[10px] leading-4 text-[var(--dim)]"
          title={`第 ${index} 块`}
        >
          {index}
        </span>
        <button
          className="shrink-0 rounded px-1.5 py-0.5 text-[var(--danger)] opacity-70 transition hover:bg-[var(--danger-bg)] hover:opacity-100"
          onClick={() => void deleteBlock(block.id)}
          aria-label="删除块"
        >
          删除
        </button>
        <button
          className="shrink-0 cursor-grab rounded px-1 py-0.5 text-[var(--dim)] transition hover:text-[var(--muted)]"
          {...attributes}
          {...listeners}
          aria-label="拖拽排序"
          title="拖动调整顺序"
        >
          ⋮⋮ {label}
        </button>
        <label className="ml-1 flex cursor-pointer items-center gap-1 text-[10px] text-[var(--dim)]">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggleChecked(block.id)}
            className="h-3 w-3"
            title="勾选后可在顶栏合并"
          />
          选
        </label>

        <div className="ml-auto flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          {block.type === "text" && (
            <button
              className="rounded px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => setSource((v) => !v)}
              title="在源码与渲染之间切换"
            >
              {source ? "渲染" : "源码"}
            </button>
          )}
          {longText && (
            <button
              className="rounded px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => {
                setCollapsed((v) => !v);
                setSource(false);
              }}
              title="折叠到 5 行"
            >
              {collapsed ? "展开" : "折叠"}
            </button>
          )}
          {hasImage && (
            <button
              className={cn(
                "rounded px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]",
                layer !== "normal" && "text-[var(--accent)]",
              )}
              onClick={() => cycleLayer(block.id)}
              title="卡片层级：普通 → 浮到上面 → 沉到下面"
            >
              {LAYER_LABEL[layer]}
            </button>
          )}
        </div>
      </div>

      {block.type === "text" && (
        <>
          {/*
            图文块 = 文字层 + 图片层，两块各占各的位置，互不遮挡。
            顺序由「文字在上 / 图片在上」决定，像 PS 里拖图层，不是把图塞进文字里。
          */}
          {mediaNode && mediaFirst && mediaNode}
          <TextBlock
            blockId={block.id}
            text={block.contentText}
            onCommit={(value) => void updateText(block.id, value)}
            onNewBlock={() => onNewBlock?.(block.id)}
            onMoveFocus={(dir) => onMoveFocus?.(block.id, dir)}
            onDeleteEmpty={() => void deleteBlock(block.id)}
            forceSource={source}
            collapsed={collapsed}
            onExpand={() => setCollapsed(false)}
          />
          {mediaNode && !mediaFirst && mediaNode}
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

/**
 * 图片层：一条可拖拽的独立层，能把图拖到文字上面或下面。
 * 拖到文字上方 → 图在上；拖到下方 → 图在下。松手立刻换位，不改数据结构。
 */
function MediaLayer({
  id,
  first,
  onLayoutChange,
  children,
}: {
  id: string;
  first: boolean;
  onLayoutChange: (first: boolean) => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group/media relative rounded-md",
        first ? "mb-2" : "mt-2",
        isDragging && "z-40 shadow-xl ring-1 ring-[var(--accent)]",
      )}
    >
      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[var(--dim)]">
        <button
          className="cursor-grab rounded px-1 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--muted)]"
          {...attributes}
          {...listeners}
          title="拖动图片层，可放到文字上面或下面"
        >
          ⋮⋮ 图片层
        </button>
        <span className="text-[10px]">({first ? "在文字上方" : "在文字下方"})</span>
        <button
          className="ml-auto rounded px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          onClick={() => onLayoutChange(!first)}
          title="文字层与图片层交换上下位置"
        >
          {first ? "移到下方" : "移到上方"}
        </button>
      </div>
      {children}
    </div>
  );
}
