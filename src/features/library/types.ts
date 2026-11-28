export type ItemKind = "text" | "html" | "image";

export type LibraryItem = {
  id: number;
  kind: ItemKind;
  contentText: string | null;
  contentHtml: string | null;
  imagePath: string | null;
  mime: string | null;
  byteSize: number;
  contentHash: string;
  sourceApp: string | null;
  isPinned: boolean;
  capturedAt: number;
  deletedAt: number | null;
};

export type LibraryQuery = {
  text?: string | null;
  kind?: ItemKind | null;
  pinnedOnly?: boolean;
  limit?: number | null;
  offset?: number | null;
};
