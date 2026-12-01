export type BlockType = "text" | "image" | "divider";

export type Page = {
  id: number;
  title: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
};

export type Block = {
  id: number;
  pageId: number;
  type: BlockType;
  contentText: string | null;
  imagePath: string | null;
  sortKey: number;
  /** 1 = 脱离流式，按绝对坐标自由摆放 */
  freeLayer: number;
  posX: number;
  posY: number;
  posW: number;
  posZ: number;
  createdAt: number;
  updatedAt: number;
};
