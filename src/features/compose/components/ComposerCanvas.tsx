import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import EmptyState from "../../../shared/ui/EmptyState";
import { bridgeApi } from "../../bridge/api";
import { libraryApi } from "../../library/api";
import { useDndSensors } from "../dnd/sensors";
import { verticalListSortingStrategy } from "../dnd/sortable";
import { markdownToHtml } from "../markdown";
import { useComposeStore } from "../store";
import type { Block } from "../types";
import BlockView from "./BlockView";
import FreeLayerImage from "./FreeLayerImage";

/** 图片块实际是音视频时（靠扩展名判定），预览里用 audio/video 播放。 */
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|flac|aac)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|avi)$/i;
const isMediaPath = (p: string | null) => Boolean(p && (AUDIO_EXT.test(p) || VIDEO_EXT.test(p)));

export default function ComposerCanvas({
  embedded = false,
  compact = false,
  editorWidth = "full",
  layerOrder = "textFirst",
}: {
  embedded?: boolean;
  compact?: boolean;
  editorWidth?: "narrow" | "wide" | "full";
  /** 图文块里文字与图片谁在上（两个独立图层，互不遮挡） */
  layerOrder?: "textFirst" | "imageFirst";
}) {
  const {
    currentPageId,
    pages,
    blocks,
    preview,
    loadPages,
    addTextAfter,
    startBlankBlock,
    renamePage,
    reorder,
    refreshBlocks,
    setFocusBlock,
    requestEdit,
  } = useComposeStore();
  const sensors = useDndSensors();
  const [titleDraft, setTitleDraft] = useState("");
  const [titleFocus, setTitleFocus] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    // 单窗口模式下由 Workspace 统一加载页面与订阅事件，避免重复刷新
    if (embedded) return;
    void loadPages();
    let unlisten: (() => void) | undefined;
    void subscribe<void>(EVENTS.composeChanged, () => void loadPages()).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [embedded, loadPages]);

  const page = pages.find((p) => p.id === currentPageId);
  const title = page?.title ?? "未命名页面";

  // 切换页面时把标题草稿同步成新页面
  useEffect(() => {
    setTitleDraft(title);
  }, [title, currentPageId]);

  const handleStartBlank = () => {
    void startBlankBlock();
  };

  if (!currentPageId) {
    return (
      <main className="flex-1 bg-[var(--bg)] p-10">
        <EmptyState
          text="还没有页面，点这里直接开写"
          hint="点一下新建页面并进入编辑（也可以点左侧原料）"
          onClick={handleStartBlank}
        />
      </main>
    );
  }

  const commitTitle = () => {
    const next = titleDraft.trim();
    if (!next || next === title) {
      setTitleDraft(title);
      return;
    }
    void renamePage(currentPageId, next);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    void reorder(Number(active.id), Number(over.id));
  };

  const handleNewBlock = (id: number) => {
    void addTextAfter(id).then((newId) => {
      if (newId) requestEdit(newId);
    });
  };

  const handleMoveFocus = (id: number, dir: -1 | 1) => {
    const index = blocks.findIndex((b) => b.id === id);
    const target = blocks[index + dir];
    if (!target || target.type !== "text") return;
    document.querySelector<HTMLTextAreaElement>(`textarea[data-block-id="${target.id}"]`)?.focus();
  };

  // 编辑器空白处粘贴：直接读取系统剪贴板插入为新块。
  const handleCanvasPaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") return;
    e.preventDefault();
    void bridgeApi
      .pasteClipboardAsBlock(currentPageId)
      .then(() => refreshBlocks(currentPageId))
      .catch(() => undefined);
  };

  // 原生 DnD：原料拖到块之间的放置区。
  // 同窗口（左侧原料流）走 dataTransfer；跨窗口（监视小窗）走 Rust 全局槽中转。
  const handleDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("application/x-clip199-item");
    if (raw) {
      const itemId = Number(raw);
      if (Number.isFinite(itemId)) {
        void bridgeApi
          .insertItemAt(itemId, currentPageId, index)
          .then(() => refreshBlocks(currentPageId))
          .catch(() => undefined);
      }
      return;
    }
    // 跨窗口拖拽：取走监视小窗在 Rust 侧登记的原料 id
    void libraryApi
      .dragTake()
      .then((itemId) => {
        if (itemId == null) return;
        void bridgeApi
          .insertItemAt(itemId, currentPageId, index)
          .then(() => refreshBlocks(currentPageId))
          .catch(() => undefined);
      })
      .catch(() => undefined);
  };

  // 画布兜底 drop：拖到放置窄条之外时插入到末尾，方便跨窗口拖拽粗放命中
  const handleCanvasDrop = (e: React.DragEvent) => {
    setDragOver(false);
    // 若落点本身就是放置窄条，交给窄条处理，避免重复插入
    if ((e.target as HTMLElement).dataset.clipDropZone === "1") return;
    e.preventDefault();
    const raw = e.dataTransfer.getData("application/x-clip199-item");
    if (raw) {
      const itemId = Number(raw);
      if (Number.isFinite(itemId)) {
        void bridgeApi
          .insertItemAt(itemId, currentPageId, flowBlocks.length)
          .then(() => refreshBlocks(currentPageId))
          .catch(() => undefined);
      }
      return;
    }
    void libraryApi
      .dragTake()
      .then((itemId) => {
        if (itemId == null) return;
        void bridgeApi
          .insertItemAt(itemId, currentPageId, flowBlocks.length)
          .then(() => refreshBlocks(currentPageId))
          .catch(() => undefined);
      })
      .catch(() => undefined);
  };

  const dropZone = (index: number) => (
    <div
      data-clip-drop-zone="1"
      className="h-1.5 rounded transition hover:bg-[var(--accent-soft)]"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        e.stopPropagation();
        handleDrop(e, index);
      }}
      title="拖到这里插入"
    />
  );

  const widthClass =
    editorWidth === "narrow" ? "max-w-3xl" : editorWidth === "wide" ? "max-w-6xl" : "max-w-none";

  // 自由层图片脱离流式序列，按绝对坐标摆放；音视频始终留在流里。
  const flowBlocks = blocks.filter((b) => !b.freeLayer || isMediaPath(b.imagePath));
  const freeBlocks = blocks.filter((b) => Boolean(b.freeLayer) && !isMediaPath(b.imagePath));
  const freeMinHeight = freeBlocks.length
    ? Math.max(560, ...freeBlocks.map((b) => (b.posY || 0) + 420))
    : 0;
  const reload = () => void refreshBlocks(currentPageId);

  /** 预览态：块按 Markdown 渲染成只读排版 */
  const renderPreview = (block: Block) => {
    if (block.type === "divider") {
      return <hr className="my-6 border-0 border-t border-[var(--line)]" />;
    }
    const media = block.imagePath ? convertFileSrc(block.imagePath) : null;
    const isAudio = block.imagePath ? AUDIO_EXT.test(block.imagePath) : false;
    const isVideo = block.imagePath ? VIDEO_EXT.test(block.imagePath) : false;
    return (
      <div className="py-1">
        {block.type === "text" && block.contentText && (
          <div
            className="md-preview text-[15px] leading-8 text-[var(--text)]"
            dangerouslySetInnerHTML={{ __html: markdownToHtml(block.contentText) }}
          />
        )}
        {media &&
          (isAudio ? (
            <audio controls src={media} className="my-3 w-full" />
          ) : isVideo ? (
            <video
              controls
              preload="metadata"
              src={media}
              className="my-3 max-h-[520px] w-full rounded-md border border-[var(--line)]"
            />
          ) : (
            <img
              src={media}
              alt="图片"
              className="my-3 max-h-[520px] w-full rounded-md border border-[var(--line)] object-contain"
            />
          ))}
      </div>
    );
  };

  return (
    <main
      className={`flex-1 overflow-y-auto bg-[var(--bg)] ${
        dragOver ? "ring-2 ring-inset ring-[var(--accent)]" : ""
      } ${compact ? "px-3 py-3" : "px-6 py-6"}`}
      onPaste={handleCanvasPaste}
      onDragOver={(e) => {
        // 跨窗口拖拽时 dataTransfer.types 可能为空，必须无条件 preventDefault 才能接收 drop
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        const types = Array.from(e.dataTransfer.types);
        setDragOver(
          types.includes("application/x-clip199-item") || types.includes("Files"),
        );
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={handleCanvasDrop}
      tabIndex={-1}
    >
      <div
        className={`page-surface relative isolate mx-auto rounded-xl border border-[var(--line)] bg-[var(--panel)] shadow-sm ${widthClass} ${
          compact ? "p-6" : "p-8 md:p-10"
        }`}
      >
        <div className={`border-b border-[var(--line)] ${compact ? "mb-4 pb-2" : "mb-6 pb-4"}`}>
          <input
            value={titleFocus ? titleDraft : title}
            onFocus={() => {
              setTitleDraft(title);
              setTitleFocus(true);
            }}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              setTitleFocus(false);
              commitTitle();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                (e.target as HTMLInputElement).blur();
              }
              if (e.key === "Escape") {
                setTitleDraft(title);
                setTitleFocus(false);
                (e.target as HTMLInputElement).blur();
              }
            }}
            placeholder="无标题"
            title="点一下直接改名，标签页同步"
            className="w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-2xl font-semibold text-[var(--head)] outline-none transition placeholder:text-[var(--dim)] hover:border-[var(--line)] focus:border-[var(--accent)] focus:bg-[var(--input)]"
          />
        </div>

        {preview ? (
          <div className="relative" style={freeMinHeight ? { minHeight: freeMinHeight } : undefined}>
            {blocks.length === 0 ? (
              <EmptyState
                text="这一页还没有内容"
                hint="点这里直接开写（也可点左侧原料插入）"
                onClick={handleStartBlank}
              />
            ) : (
              <>
                {flowBlocks.map((b) => (
                  <div key={b.id}>{renderPreview(b)}</div>
                ))}
                {freeBlocks.map((b) => (
                  <FreeLayerImage key={b.id} block={b} onChanged={reload} readonly />
                ))}
              </>
            )}
          </div>
        ) : (
          <div className="relative" style={freeMinHeight ? { minHeight: freeMinHeight } : undefined}>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext
                items={flowBlocks.map((b) => b.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-1" style={{ position: "relative", zIndex: 0 }}>
                  {dropZone(0)}
                  {flowBlocks.length === 0 ? (
                    <EmptyState
                      text={
                        embedded
                          ? "这一页还是空的，点这里直接开写"
                          : "这一页还是空的，点这里直接开写"
                      }
                      hint="没原料也能写：点一下就会出现可编辑的卡片"
                      onClick={handleStartBlank}
                    />
                  ) : (
                    flowBlocks.map((block, i) => (
                      <div key={block.id}>
                        <BlockView
                          block={block}
                          index={i + 1}
                          layerOrder={layerOrder}
                          onNewBlock={handleNewBlock}
                          onMoveFocus={handleMoveFocus}
                          onFocusBlock={setFocusBlock}
                        />
                        {dropZone(i + 1)}
                      </div>
                    ))
                  )}
                </div>
              </SortableContext>
            </DndContext>
            {freeBlocks.map((b) => (
              <FreeLayerImage key={b.id} block={b} onChanged={reload} />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
