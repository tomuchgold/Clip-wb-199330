import { create } from "zustand";
import { settingsApi } from "../settings/api";
import { composeApi } from "./api";
import type { Block, Page } from "./types";

const LAST_PAGE_KEY = "ui.lastPageId";
let restoredOnce = false;

export type TemplateKey = "heading" | "subheading" | "list" | "quote" | "code";
export const TEMPLATES: Record<TemplateKey, { label: string; content: string }> = {
  heading: { label: "标题", content: "# 标题" },
  subheading: { label: "小标题", content: "## 小标题" },
  list: { label: "清单", content: "- 项目一\n- 项目二" },
  quote: { label: "引用", content: "> 引用内容" },
  code: { label: "代码块", content: "```\n代码\n```" },
};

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
  insertTemplate: (template: TemplateKey) => Promise<number | null>;
  addTextAfter: (id: number) => Promise<number | null>;
  mergeBlocks: (ids: number[]) => Promise<void>;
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

      // 首次加载：尝试恢复上次编辑的页面
      let current = get().currentPageId;
      if (!current && !restoredOnce) {
        restoredOnce = true;
        const saved = await settingsApi.get(LAST_PAGE_KEY).catch(() => null);
        const savedId = saved ? Number(saved) : NaN;
        if (Number.isFinite(savedId) && pages.some((p) => p.id === savedId)) {
          current = savedId;
        }
      }

      if (current && pages.some((p) => p.id === current)) {
        set({ currentPageId: current });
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
    void settingsApi.set(LAST_PAGE_KEY, String(id)).catch(() => undefined);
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
  insertTemplate: async (template) => {
    const pageId = get().currentPageId;
    if (!pageId) return null;
    try {
      const created = await composeApi.createBlock(pageId, "text", TEMPLATES[template].content, null);
      await get().refreshBlocks(pageId);
      return created.id;
    } catch (error) {
      console.error(error);
      return null;
    }
  },
  addTextAfter: async (id) => {
    const pageId = get().currentPageId;
    if (!pageId) return null;
    const blocks = get().blocks;
    const index = blocks.findIndex((b) => b.id === id);
    if (index < 0) return null;
    try {
      // 后端要求文本非空，用单个空格占位
      const created = await composeApi.createBlock(pageId, "text", " ", null);
      // createBlock 插到末尾，移动到目标块之后（底层命令接收目标 index）
      const targetIndex = index + 1;
      if (targetIndex < blocks.length + 1) {
        await composeApi.reorder(pageId, created.id, targetIndex);
      }
      await get().refreshBlocks(pageId);
      return created.id;
    } catch (error) {
      console.error(error);
      return null;
    }
  },
  mergeBlocks: async (ids) => {
    const pageId = get().currentPageId;
    if (!pageId || ids.length < 2) return;
    try {
      await composeApi.mergeBlocks(pageId, ids);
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
