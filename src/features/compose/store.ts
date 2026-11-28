import { create } from "zustand";
import { composeApi } from "./api";
import type { Block, Page } from "./types";

type ComposeStore = {
  pages: Page[];
  currentPageId: number | null;
  blocks: Block[];
  loading: boolean;
  loadPages: () => Promise<void>;
  selectPage: (id: number) => Promise<void>;
  createPage: (title: string) => Promise<Page>;
  renamePage: (id: number, title: string) => Promise<void>;
  deletePage: (id: number) => Promise<void>;
  refreshBlocks: (pageId: number) => Promise<void>;
  addDivider: () => Promise<void>;
  updateText: (id: number, text: string) => Promise<void>;
  deleteBlock: (id: number) => Promise<void>;
  reorder: (activeId: number, overId: number) => Promise<void>;
};

export const useComposeStore = create<ComposeStore>((set, get) => ({
  pages: [],
  currentPageId: null,
  blocks: [],
  loading: false,
  loadPages: async () => {
    try {
      const pages = await composeApi.listPages();
      set({ pages });
      const current = get().currentPageId;
      if (current && pages.some((p) => p.id === current)) {
        await get().refreshBlocks(current);
      } else if (pages[0]) {
        await get().selectPage(pages[0].id);
      } else {
        set({ currentPageId: null, blocks: [] });
      }
    } catch (error) {
      console.error(error);
    }
  },
  selectPage: async (id) => {
    set({ currentPageId: id });
    await get().refreshBlocks(id);
  },
  createPage: async (title) => {
    const page = await composeApi.createPage(title);
    await get().loadPages();
    await get().selectPage(page.id);
    return page;
  },
  renamePage: async (id, title) => {
    await composeApi.renamePage(id, title);
    await get().loadPages();
  },
  deletePage: async (id) => {
    await composeApi.deletePage(id);
    if (get().currentPageId === id) {
      set({ currentPageId: null, blocks: [] });
    }
    await get().loadPages();
  },
  refreshBlocks: async (pageId) => {
    set({ loading: true });
    try {
      set({ blocks: await composeApi.listBlocks(pageId) });
    } catch (error) {
      console.error(error);
    } finally {
      set({ loading: false });
    }
  },
  addDivider: async () => {
    const pageId = get().currentPageId;
    if (!pageId) return;
    try {
      await composeApi.createBlock(pageId, "divider");
      await get().refreshBlocks(pageId);
    } catch (error) {
      console.error(error);
    }
  },
  updateText: async (id, text) => {
    await composeApi.updateText(id, text);
    const pageId = get().currentPageId;
    if (pageId) await get().refreshBlocks(pageId);
  },
  deleteBlock: async (id) => {
    await composeApi.deleteBlock(id);
    const pageId = get().currentPageId;
    if (pageId) await get().refreshBlocks(pageId);
  },
  reorder: async (activeId, overId) => {
    const pageId = get().currentPageId;
    const blocks = get().blocks;
    if (!pageId) return;
    const from = blocks.findIndex((b) => b.id === activeId);
    const to = blocks.findIndex((b) => b.id === overId);
    if (from < 0 || to < 0 || from === to) return;
    try {
      set({ blocks: await composeApi.reorder(pageId, activeId, to) });
    } catch (error) {
      console.error(error);
      await get().refreshBlocks(pageId);
    }
  },
}));
