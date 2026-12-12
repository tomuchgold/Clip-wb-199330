import { cmd } from "../../shared/lib/ipc";
import type { Block, BlockType, NoteSearchHit, Page } from "./types";

export const composeApi = {
  listPages: () => cmd<Page[]>("page_list"),
  /** 全局搜索所有笔记（标题 + 正文），camelCase 参数 */
  searchNotes: (query: string) => cmd<NoteSearchHit[]>("notes_search", { query }),
  usedItemIds: () => cmd<number[]>("used_item_ids"),
  createPage: (title: string) => cmd<Page>("page_create", { title }),
  renamePage: (id: number, title: string) => cmd<void>("page_rename", { id, title }),
  deletePage: (id: number) => cmd<void>("page_delete", { id }),
  listBlocks: (pageId: number) => cmd<Block[]>("block_list", { pageId }),
  createBlock: (
    pageId: number,
    kind: BlockType,
    contentText: string | null = null,
    imagePath: string | null = null,
  ) => cmd<Block>("block_create", { pageId, kind, contentText, imagePath }),
  updateText: (id: number, text: string) => cmd<void>("block_update_text", { id, text }),
  setFreeLayout: (
    id: number,
    free: boolean,
    x: number,
    y: number,
    w: number,
    z: number,
  ) => cmd<void>("block_set_free_layout", { id, free, x, y, w, z }),
  deleteBlock: (id: number) => cmd<void>("block_delete", { id }),
  mergeBlocks: (pageId: number, ids: number[]) =>
    cmd<Block>("block_merge", { pageId, ids }),
  reorder: (pageId: number, blockId: number, newIndex: number) =>
    cmd<Block[]>("block_reorder", { pageId, blockId, newIndex }),
};
