import { cmd } from "../../shared/lib/ipc";
import type { LibraryItem, LibraryQuery } from "./types";

export const libraryApi = {
  list: (query: LibraryQuery) => cmd<LibraryItem[]>("library_list", { query }),
  pin: (id: number, pinned: boolean) => cmd<void>("library_pin", { id, pinned }),
  remove: (id: number) => cmd<void>("library_delete", { id }),
  removeMany: (ids: number[]) => cmd<number>("library_delete_many", { ids }),
  clear: () => cmd<number>("library_clear"),
  /** 跨窗口拖拽：监视小窗拖拽时登记原料 id */
  dragBegin: (itemId: number) => cmd<void>("library_drag_begin", { itemId }),
  /** 跨窗口拖拽：拖拽结束时清空 */
  dragCancel: () => cmd<void>("library_drag_cancel"),
  /** 跨窗口拖拽：主窗口 drop 时取走原料 id */
  dragTake: () => cmd<number | null>("library_drag_take"),
};
