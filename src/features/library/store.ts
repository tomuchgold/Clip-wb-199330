import { create } from "zustand";
import { libraryApi } from "./api";
import type { LibraryItem, LibraryQuery } from "./types";

type LibraryStore = {
  items: LibraryItem[];
  query: LibraryQuery;
  loading: boolean;
  refresh: () => Promise<void>;
  setQuery: (patch: Partial<LibraryQuery>) => Promise<void>;
  pin: (id: number, pinned: boolean) => Promise<void>;
  remove: (id: number) => Promise<void>;
  clear: () => Promise<void>;
};

export const useLibraryStore = create<LibraryStore>((set, get) => ({
  items: [],
  query: {},
  loading: false,
  refresh: async () => {
    set({ loading: true });
    try {
      set({ items: await libraryApi.list(get().query) });
    } catch (error) {
      console.error(error);
    } finally {
      set({ loading: false });
    }
  },
  setQuery: async (patch) => {
    set({ query: { ...get().query, ...patch } });
    await get().refresh();
  },
  pin: async (id, pinned) => {
    await libraryApi.pin(id, pinned);
    await get().refresh();
  },
  remove: async (id) => {
    await libraryApi.remove(id);
    await get().refresh();
  },
  clear: async () => {
    await libraryApi.clear();
    await get().refresh();
  },
}));
