import { create } from "zustand";
import { captureApi } from "./api";
import type { CaptureState } from "./types";

type CaptureStore = {
  state: CaptureState;
  busy: boolean;
  refresh: () => Promise<void>;
  toggle: () => Promise<void>;
  setPaused: (paused: boolean) => Promise<void>;
  captureNow: () => Promise<void>;
};

const initial: CaptureState = {
  running: false,
  paused: false,
  diagnostics: {
    alive: false,
    reads: 0,
    captures: 0,
    errors: 0,
    skipped: 0,
    lastError: null,
    lastCaptureAt: null,
    lastCaptureKind: null,
    lastProbe: null,
  },
};

export const useCaptureStore = create<CaptureStore>((set, get) => ({
  state: initial,
  busy: false,
  refresh: async () => {
    try {
      set({ state: await captureApi.status() });
    } catch (error) {
      console.error(error);
    }
  },
  toggle: async () => {
    set({ busy: true });
    try {
      const next = get().state.running
        ? await captureApi.stop()
        : await captureApi.start();
      set({ state: next });
    } catch (error) {
      console.error(error);
    } finally {
      set({ busy: false });
    }
  },
  setPaused: async (paused) => {
    try {
      set({ state: await captureApi.pause(paused) });
    } catch (error) {
      console.error(error);
    }
  },
  captureNow: async () => {
    set({ busy: true });
    try {
      await captureApi.once();
    } catch (error) {
      console.error(error);
    } finally {
      set({ busy: false });
    }
  },
}));
