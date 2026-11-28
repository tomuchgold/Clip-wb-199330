import { create } from "zustand";
import { platformApi } from "./api";

type PlatformStore = {
  autostart: boolean;
  refresh: () => Promise<void>;
  setAutostart: (enabled: boolean) => Promise<void>;
};

export const usePlatformStore = create<PlatformStore>((set, get) => ({
  autostart: false,
  refresh: async () => {
    try {
      set({ autostart: await platformApi.autostartStatus() });
    } catch (error) {
      console.error(error);
    }
  },
  setAutostart: async (enabled) => {
    await platformApi.setAutostart(enabled);
    await get().refresh();
  },
}));
