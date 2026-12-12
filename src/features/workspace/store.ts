import { create } from "zustand";
import { subscribe, EVENTS } from "../../app/events";
import { libraryApi } from "../library/api";
import type { LibraryItem } from "../library/types";
import type { ClipboardCapturedPayload } from "../capture/types";

/**
 * 原料流：忠实反映剪贴板捕获到的内容，不人为截断条数。
 * 数据来自捕获事件的实时推送，初次加载取最近一批作为种子。
 * 是否清理完全交给用户（多选删除），程序不替用户丢内容。
 */
const LOAD_LIMIT = 2000;

type RawStore = {
  items: LibraryItem[];
  loaded: boolean;
  /** 当前勾选的原料 id */
  selected: number[];
  load: () => Promise<void>;
  /** 收到新捕获事件时插入前面（按 id 去重），不截断 */
  push: (item: LibraryItem) => void;
  /** 置顶 / 取消置顶，置顶项排前面 */
  togglePin: (item: LibraryItem) => Promise<void>;
  /** 勾选 / 取消勾选单条 */
  toggleSelect: (id: number) => void;
  /** 全选 / 取消全选 */
  selectAll: (selected: boolean) => void;
  /** 清空勾选 */
  clearSelection: () => void;
  /** 批量删除勾选的原料（软删除，不影响已插入的块） */
  removeSelected: () => Promise<number>;
  /** 订阅剪贴板捕获事件，返回清理函数 */
  bind: () => Promise<() => void>;
  /** 置顶 / 删除失败时的提示，不再静默吞掉 */
  error: string | null;
  clearError: () => void;
};

export const useRawStore = create<RawStore>((set, get) => ({
  items: [],
  loaded: false,
  selected: [],
  error: null,
  clearError: () => set({ error: null }),
  load: async () => {
    try {
      const items = await libraryApi.list({ limit: LOAD_LIMIT });
      set({ items, error: null });
    } catch (e) {
      // 不再静默吞掉：加载失败必须在界面上可见，否则"原料空了"无从排查。
      set({ error: `原料加载失败：${String(e)}` });
    } finally {
      set({ loaded: true });
    }
  },
  push: (item) =>
    set((state) => {
      if (state.items.some((i) => i.id === item.id)) return state;
      return { items: [item, ...state.items] };
    }),
  togglePin: async (item) => {
    try {
      await libraryApi.pin(item.id, !item.isPinned);
      set((state) => ({
        items: state.items
          .map((i) => (i.id === item.id ? { ...i, isPinned: !item.isPinned } : i))
          .sort((a, b) => Number(b.isPinned) - Number(a.isPinned)),
        error: null,
      }));
    } catch (e) {
      set({ error: `收藏失败：${String(e)}` });
    }
  },
  toggleSelect: (id) =>
    set((state) => ({
      selected: state.selected.includes(id)
        ? state.selected.filter((x) => x !== id)
        : [...state.selected, id],
    })),
  selectAll: (selected) =>
    set((state) => ({ selected: selected ? state.items.map((i) => i.id) : [] })),
  clearSelection: () => set({ selected: [] }),
  removeSelected: async () => {
    const ids = get().selected;
    if (ids.length === 0) return 0;
    try {
      const count = await libraryApi.removeMany(ids);
      const removed = new Set(ids);
      set((state) => ({
        items: state.items.filter((i) => !removed.has(i.id)),
        selected: [],
        error: null,
      }));
      return count;
    } catch (e) {
      set({ error: `删除失败：${String(e)}` });
      return 0;
    }
  },
  bind: async () => {
    const cleanups: Array<() => void> = [];
    const off1 = await subscribe<ClipboardCapturedPayload>(EVENTS.clipboardCaptured, (p) => {
      if (!p.duplicate) get().push(p.item);
    });
    cleanups.push(off1);
    // 原料被其它窗口（如监视小窗）删除/置顶后，重新加载列表保持一致
    const off2 = await subscribe<void>(EVENTS.libraryChanged, () => {
      void get().load();
    });
    cleanups.push(off2);
    return () => cleanups.forEach((fn) => fn());
  },
}));
