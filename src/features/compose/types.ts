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
  createdAt: number;
  updatedAt: number;
};
