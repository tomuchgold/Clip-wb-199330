import { create } from "zustand";

/**
 * 图片卡片的叠放层级：普通 / 浮到上面（压住相邻卡片）/ 沉到下面（被相邻卡片压住）。
 * 只是显示效果，不动文档结构，导出仍是正常流式排版。
 */
export type BlockLayer = "normal" | "up" | "down";

const KEY = "clip199.blockLayer";
const ORDER_KEY = "clip199.blockOrder";

function load(): Record<number, BlockLayer> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const out: Record<number, BlockLayer> = {};
    for (const [k, v] of Object.entries(parsed ?? {})) {
      if (v === "up" || v === "down" || v === "normal") out[Number(k)] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persist(layers: Record<number, BlockLayer>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(layers));
  } catch {
    // 忽略
  }
}

/** 块内两层的上下顺序：文字层在上 / 图片层在上 */
export type InnerOrder = "textFirst" | "imageFirst";

type LayerStore = {
  layers: Record<number, BlockLayer>;
  /** 每个图文块自己的层序，没设过就跟随全局偏好 */
  orders: Record<number, InnerOrder>;
  cycle: (id: number) => void;
  reset: (id: number) => void;
  setOrder: (id: number, order: InnerOrder) => void;
  clearOrders: () => void;
};

function loadOrders(): Record<number, InnerOrder> {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const out: Record<number, InnerOrder> = {};
    for (const [k, v] of Object.entries(parsed ?? {})) {
      if (v === "textFirst" || v === "imageFirst") out[Number(k)] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persistOrders(orders: Record<number, InnerOrder>) {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(orders));
  } catch {
    // 忽略
  }
}

export const useBlockLayer = create<LayerStore>((set, get) => ({
  layers: load(),
  orders: loadOrders(),
  cycle: (id) => {
    const cur = get().layers[id] ?? "normal";
    const next: BlockLayer = cur === "normal" ? "up" : cur === "up" ? "down" : "normal";
    const layers = { ...get().layers, [id]: next };
    persist(layers);
    set({ layers });
  },
  reset: (id) => {
    const layers = { ...get().layers };
    delete layers[id];
    persist(layers);
    set({ layers });
  },
  setOrder: (id, order) => {
    const orders = { ...get().orders, [id]: order };
    persistOrders(orders);
    set({ orders });
  },
  clearOrders: () => {
    persistOrders({});
    set({ orders: {} });
  },
}));

/** 层级对应的样式：负外边距 + z-index，造成"叠在其他卡片上/下"的观感 */
export function layerClass(layer: BlockLayer): string {
  if (layer === "up") return "-my-3 z-30 shadow-2xl ring-1 ring-[var(--line)]";
  if (layer === "down") return "-mt-8 z-0";
  return "z-10";
}

export const LAYER_LABEL: Record<BlockLayer, string> = {
  normal: "普通",
  up: "浮上",
  down: "沉下",
};
