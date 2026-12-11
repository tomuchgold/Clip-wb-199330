import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { cn } from "../../../shared/lib/cn";
import { composeApi } from "../api";
import { layerClass, LAYER_LABEL, useBlockLayer } from "../blockLayer";
import { useComposeStore } from "../store";
import type { Block } from "../types";
import { toneBg, toneOfIndex } from "../../workspace/tone";
import DividerBlock from "./DividerBlock";
import ImageBlock from "./ImageBlock";
import TextBlock from "./TextBlock";

/** 音视频块复用图片块的存储位，靠扩展名分流渲染。 */
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|flac|aac)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|avi)$/i;

function MediaBlock({ path, onRemove }: { path: string; onRemove: () => void }) {
  const name = path.split("/").pop() ?? "媒体";
  const isVideo = VIDEO_EXT.test(path);
  return (
    <div className="space-y-1.5">
      {isVideo ? (
        <video controls preload="metadata" src={convertFileSrc(path)} className="w-full rounded" />
      ) : (
        <audio controls src={convertFileSrc(path)} className="w-full" />
      )}
      <div className="flex items-center gap-2 text-[11px] text-[var(--dim)]">
        <span className="truncate" title={name}>
          {isVideo ? "🎬" : "♪"} {name}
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
  onNewBlock,
  onMoveFocus,
  onFocusBlock,
}: {
  block: Block;
  /** 卡片序号，从 1 开始 */
  index: number;
  /** 全局默认层序，块内没单独调过就用它 */
  layerOrder?: "textFirst" | "imageFirst";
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
  const orders = useBlockLayer((s) => s.orders);
  const setOrder = useBlockLayer((s) => s.setOrder);

  const [source, setSource] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);

  const checked = checkedIds.includes(block.id);
  const isAudio = block.imagePath ? AUDIO_EXT.test(block.imagePath) : false;
  const isVideo = block.imagePath ? VIDEO_EXT.test(block.imagePath) : false;
  const isMedia = isAudio || isVideo;
  const hasImage = Boolean(block.imagePath) && !isMedia;
  const label =
    block.type === "text"
      ? "文字"
      : block.type === "image"
        ? isAudio ? "音频" : isVideo ? "视频" : "图片"
        : "分隔线";

  // 本块自己的层序（拖过就记住），没拖过跟随全局
  const innerOrder = orders[block.id] ?? (layerOrder === "imageFirst" ? "imageFirst" : "textFirst");
  const mediaFirst = innerOrder === "imageFirst";

  const mediaNode = block.imagePath ? (
    <MediaLayer
      first={mediaFirst}
      textRef={textRef}
      onDrop={(first) => setOrder(block.id, first ? "imageFirst" : "textFirst")}
      onToggle={() => setOrder(block.id, mediaFirst ? "textFirst" : "imageFirst")}
    >
      {isMedia ? (
        <MediaBlock path={block.imagePath} onRemove={() => void deleteBlock(block.id)} />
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
  // 相邻卡片轮换配色，和左侧原料同一套色板；勾选态优先用强调色
  const tone = toneOfIndex(index);

  /** 从当前流式位置原地转为自由层：坐标取块在页面上的实际位置 */
  const makeFree = () => {
    const el = document.querySelector<HTMLElement>(`[data-block-id="${block.id}"]`);
    const surface = el?.closest<HTMLElement>(".page-surface");
    const r = el?.getBoundingClientRect();
    const sr = surface?.getBoundingClientRect();
    const x = r && sr ? Math.max(0, r.left - sr.left) : 40;
    const y = r && sr ? Math.max(0, r.top - sr.top) : 40;
    void composeApi
      .setFreeLayout(block.id, true, x, y, 360, 0)
      .then(() => void refreshBlocks(block.pageId));
  };

  return (
    <div
      ref={setNodeRef}
      data-block-id={block.id}
      className={cn(
        "group relative rounded-lg border border-l-4 px-3 py-2",
        checked
          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
          : "border-transparent hover:border-[var(--line)]",
        // 整块可以抬到相邻卡片上面 / 沉到下面
        block.type === "image" || hasImage ? layerClass(layer) : "z-10",
        isDragging && "z-40 border-[var(--accent)] bg-[var(--panel)] shadow-lg",
      )}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        borderLeftColor: checked || isDragging ? undefined : tone.bar,
        backgroundColor:
          checked || isDragging ? undefined : toneBg(tone, index),
      }}
      onFocusCapture={() => onFocusBlock?.(block.id)}
      onMouseDown={() => onFocusBlock?.(block.id)}
    >
      {/* 卡片抬头：序号 · 删除 · 拖拽 · 勾选 · 右侧工具 */}
      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
        <span
          className="min-w-5 shrink-0 rounded px-1 text-center font-mono text-[10px] font-semibold leading-4 text-[var(--on-accent)]"
          style={{ backgroundColor: tone.bar }}
          title={`第 ${index} 块 · 相邻卡片不同色`}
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
              title="整块层级：普通 → 浮到上面 → 沉到下面"
            >
              {LAYER_LABEL[layer]}
            </button>
          )}
          {hasImage && (
            <button
              className="rounded px-1.5 py-0.5 text-[var(--accent)] transition hover:bg-[var(--hover)]"
              onClick={makeFree}
              title="脱离流式排版：可拖到页面任意坐标、缩放、衬于文字下方或浮于文字上方（图文块会保留文字）"
            >
              自由排版
            </button>
          )}
        </div>
      </div>

      {block.type === "text" && (
        <>
          {/*
            图文块 = 文字层 + 图片层。两层的上下顺序独立保存：
            拖「图片层」的把手到文字上方 / 下方，松手即换位，跟 PS 图层一样。
          */}
          {mediaNode && mediaFirst && mediaNode}
          <div ref={textRef}>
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
          </div>
          {mediaNode && !mediaFirst && mediaNode}
        </>
      )}

      {block.type === "image" &&
        (isMedia ? (
          <MediaBlock path={block.imagePath ?? ""} onRemove={() => void deleteBlock(block.id)} />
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
 * 图片层：按住把手上下拖，拖到文字上方 / 下方松手即换位。
 * 拖动时画一条虚线指示"会插到这里"，松手前不动版面。
 */
function MediaLayer({
  first,
  textRef,
  onDrop,
  onToggle,
  children,
}: {
  first: boolean;
  textRef: React.RefObject<HTMLDivElement>;
  onDrop: (first: boolean) => void;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const [pointerY, setPointerY] = useState<number | null>(null);
  const [hint, setHint] = useState<"up" | "down" | null>(null);
  const active = useRef(false);

  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current = true;
    setDragging(true);
    setPointerY(e.clientY);
    setHint(null);
  };

  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!active.current) return;
    setPointerY(e.clientY);
    const rect = textRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHint(e.clientY < rect.top + rect.height / 2 ? "up" : "down");
  };

  const finish = () => {
    if (!active.current) return;
    active.current = false;
    setDragging(false);
    setPointerY(null);
    if (hint) onDrop(hint === "up");
    setHint(null);
  };

  return (
    <div
      className={cn(
        "group/media relative rounded-md transition",
        first ? "mb-2" : "mt-2",
        dragging && "ring-1 ring-[var(--accent)]",
      )}
    >
      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[var(--dim)]">
        <button
          className="cursor-grab rounded px-1 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--muted)]"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          title="按住上下拖，可放到文字上面或下面"
        >
          ⋮⋮ 图片层
        </button>
        <span className={cn("text-[10px]", dragging && "text-[var(--accent)]")}>
          {dragging
            ? hint === "up"
              ? "松手放到文字上方"
              : hint === "down"
                ? "松手放到文字下方"
                : "拖动中…"
            : first
              ? "（在文字上方）"
              : "（在文字下方）"}
        </span>
        <button
          className="ml-auto rounded px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          onClick={onToggle}
          title="文字层与图片层交换上下位置"
        >
          {first ? "移到下方" : "移到上方"}
        </button>
      </div>
      {children}

      {/* 拖动时的插入位置指示线 */}
      {dragging && pointerY !== null && (
        <div
          className="pointer-events-none fixed inset-x-0 z-50 flex items-center gap-2 px-6"
          style={{ top: pointerY - 1 }}
        >
          <span className="h-0.5 flex-1 bg-[var(--accent)]" />
          <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] text-[var(--on-accent)]">
            {hint === "up" ? "放到文字上方" : hint === "down" ? "放到文字下方" : ""}
          </span>
          <span className="h-0.5 flex-1 bg-[var(--accent)]" />
        </div>
      )}
    </div>
  );
}
