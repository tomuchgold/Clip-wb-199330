import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { useEffect } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import Button from "../../../shared/ui/Button";
import EmptyState from "../../../shared/ui/EmptyState";
import { useDndSensors } from "../dnd/sensors";
import { verticalListSortingStrategy } from "../dnd/sortable";
import { useComposeStore } from "../store";
import BlockView from "./BlockView";

export default function ComposerCanvas({ embedded = false }: { embedded?: boolean }) {
  const { currentPageId, pages, blocks, loadPages, addDivider, reorder } = useComposeStore();
  const sensors = useDndSensors();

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

  if (!currentPageId) {
    return (
      <main className="flex-1 bg-slate-50 p-10">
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

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 p-8">
      <div className="mx-auto max-w-3xl rounded-xl bg-white p-10 shadow-sm">
        <div className="mb-8 flex items-center justify-between border-b border-slate-200 pb-4">
          <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
          <Button onClick={() => void addDivider()}>插入分隔线</Button>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={blocks.map((b) => b.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-1">
              {blocks.length === 0 ? (
                <EmptyState
                  text={embedded ? "点左侧原料插入，或在上方插入分隔线" : "从素材库插入内容，开始创作"}
                />
              ) : (
                blocks.map((block) => <BlockView key={block.id} block={block} />)
              )}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </main>
  );
}
