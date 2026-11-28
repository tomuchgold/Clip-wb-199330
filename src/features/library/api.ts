import { cmd } from "../../shared/lib/ipc";
import type { LibraryItem, LibraryQuery } from "./types";

export const libraryApi = {
  list: (query: LibraryQuery) => cmd<LibraryItem[]>("library_list", { query }),
  pin: (id: number, pinned: boolean) => cmd<void>("library_pin", { id, pinned }),
  remove: (id: number) => cmd<void>("library_delete", { id }),
  clear: () => cmd<number>("library_clear"),
};
