import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { useEffect, useState } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import Button from "../../../shared/ui/Button";
import EmptyState from "../../../shared/ui/EmptyState";
import { bridgeApi } from "../../bridge/api";
import { useDndSensors } from "../dnd/sensors";
import { verticalListSortingStrategy } from "../dnd/sortable";
import { TEMPLATES, useComposeStore, type TemplateKey } from "../store";
import BlockView from "./BlockView";

export default function ComposerCanvas({
  embedded = false,
  compact = false,
  editorWidth = "full",
}: {
  embedded?: boolean;
  compact?: boolean;
  editorWidth?: "narrow" | "wide" | "full";
}) {
  const {
    currentPageId,
    pages,
    blocks,
    loadPages,
    addDivider,
    insertTemplate,
    addTextAfter,
    mergeBlocks,
    reorder,
    refreshBlocks,
  } = useComposeStore();
  const sensors = useDndSensors();
  const [checked, setChecked] = useState<number[]>([]);
  const [showTemplates, setShowTemplates] = useState(false);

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

  // 切换页面时清空勾选
  useEffect(() => setChecked([]), [currentPageId]);
  // 块变化后剔除已不存在的勾选
  useEffect(() => {
    setChecked((prev) => {
      const alive = new Set(blocks.map((b) => b.id));
      const next = prev.filter((id) => alive.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [blocks]);

  if (!currentPageId) {
    return (
      <main className="flex-1 bg-[var(--bg)] p-10">
        <EmptyState
          text={embedded ? "点击左侧原料，或新建页面开始创作" : "还没有页面，请在左侧创建一个"}
        />
      </main>
    );
  }

  const title = pages.find((p) => p.id === currentPageId)?.title ?? "未命名页面";

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      void reorder(Number(active.id), Number(over.id));
    }
  };

  const toggleCheck = (id: number) =>
    setChecked((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const handleMerge = () => {
    if (checked.length < 2) return;
    void mergeBlocks(checked).then(() => setChecked([]));
  };

  const handleNewBlock = (id: number) => {
    void addTextAfter(id).then((newId) => {
      if (newId) {
        setTimeout(() => {
          document
            .querySelector<HTMLTextAreaElement>(`textarea[data-block-id="${newId}"]`)
            ?.focus();
        }, 60);
      }
    });
  };

  const handleMoveFocus = (id: number, dir: -1 | 1) => {
    const index = blocks.findIndex((b) => b.id === id);
    const target = blocks[index + dir];
    if (!target || target.type !== "text") return;
    document
      .querySelector<HTMLTextAreaElement>(`textarea[data-block-id="${target.id}"]`)
      ?.focus();
  };

  // 编辑器空白处粘贴：直接读取系统剪贴板插入为新块。
  // 文本框内的粘贴交由文本框自身，不在此处理。
  const handleCanvasPaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") return;
    e.preventDefault();
    void bridgeApi
      .pasteClipboardAsBlock(currentPageId)
      .then(() => refreshBlocks(currentPageId))
      .catch(() => undefined);
  };

  // 原生 DnD：左侧原料拖到块之间的放置区
  const handleDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("application/x-clip199-item");
    if (!raw) return;
    const itemId = Number(raw);
    if (!Number.isFinite(itemId)) return;
    void bridgeApi
      .insertItemAt(itemId, currentPageId, index)
      .then(() => refreshBlocks(currentPageId))
      .catch(() => undefined);
  };

  const dropZone = (index: number) => (
    <div
      className="h-1.5 rounded transition hover:bg-[var(--accent-soft)]"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => handleDrop(e, index)}
      title="拖到这里插入"
    />
  );

  // 编辑区宽度：narrow 适中阅读宽度 / wide 宽 / full 铺满窗口
  const widthClass =
    editorWidth === "narrow"
      ? "max-w-3xl"
      : editorWidth === "wide"
        ? "max-w-6xl"
        : "max-w-none";

  return (
    <main
      className={`flex-1 overflow-y-auto bg-[var(--bg)] ${compact ? "px-3 py-3" : "px-6 py-6"}`}
      onPaste={handleCanvasPaste}
      tabIndex={-1}
    >
      <div
        className={`mx-auto rounded-xl border border-[var(--line)] page-surface bg-[var(--panel)] shadow-sm ${widthClass} ${
          compact ? "p-6" : "p-8 md:p-10"
        }`}
      >
        <div
          className={`flex items-center justify-between border-b border-[var(--line)] ${
            compact ? "mb-4 pb-2" : "mb-6 pb-4"
          }`}
        >
          <h1 className="text-2xl font-semibold text-[var(--head)]">{title}</h1>
          <div className="flex items-center gap-2">
            {checked.length >= 2 && (
              <button
                className="rounded bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)]"
                onClick={handleMerge}
              >
                合并选中 ({checked.length})
              </button>
            )}
            {checked.length > 0 && (
              <button
                className="rounded px-2 py-1.5 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)]"
                onClick={() => setChecked([])}
              >
                取消勾选
              </button>
            )}
            <div className="relative">
              <Button onClick={() => setShowTemplates((v) => !v)}>＋ 模板</Button>
              {showTemplates && (
                <div className="absolute right-0 top-full z-20 mt-1 w-28 rounded-md border border-[var(--line)] bg-[var(--panel)] py-1 shadow-lg">
                  {(Object.keys(TEMPLATES) as TemplateKey[]).map((key) => (
                    <button
                      key={key}
                      className="block w-full px-3 py-1.5 text-left text-xs text-[var(--text)] transition hover:bg-[var(--hover)]"
                      onClick={() => {
                        setShowTemplates(false);
                        void insertTemplate(key).then((id) => {
                          if (id) {
                            setTimeout(() => {
                              document
                                .querySelector<HTMLTextAreaElement>(`textarea[data-block-id="${id}"]`)
                                ?.focus();
                            }, 60);
                          }
                        });
                      }}
                    >
                      {TEMPLATES[key].label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Button onClick={() => void addDivider()}>分隔线</Button>
          </div>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={blocks.map((b) => b.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-1">
              {dropZone(0)}
              {blocks.length === 0 ? (
                <EmptyState
                  text={embedded ? "点左侧原料插入，或直接 Ctrl+V 粘贴" : "从素材库插入内容，开始创作"}
                />
              ) : (
                blocks.map((block, i) => (
                  <div key={block.id}>
                    <BlockView
                      block={block}
                      checked={checked.includes(block.id)}
                      onToggleCheck={toggleCheck}
                      onNewBlock={handleNewBlock}
                      onMoveFocus={handleMoveFocus}
                    />
                    {dropZone(i + 1)}
                  </div>
                ))
              )}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </main>
  );
}
