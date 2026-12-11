import { cmd } from "../../shared/lib/ipc";
import type { Block, Page } from "../compose/types";

export const bridgeApi = {
  insertItemAsBlock: (itemId: number, pageId: number) =>
    cmd<Block>("bridge_insert_item_as_block", { itemId, pageId }),
  insertItemAt: (itemId: number, pageId: number, index: number) =>
    cmd<Block[]>("bridge_insert_item_at", { itemId, pageId, index }),
  insertItemsInOrder: (itemIds: number[], pageId: number) =>
    cmd<Block[]>("bridge_insert_items_in_order", { itemIds, pageId }),
  pasteClipboardAsBlock: (pageId: number) =>
    cmd<Block>("bridge_paste_clipboard_as_block", { pageId }),
  cropBlockImage: (blockId: number, ratio: string) =>
    cmd<Block>("bridge_crop_block_image", { blockId, ratio }),
  readAssetDataUrl: (path: string) => cmd<string>("asset_read_data_url", { path }),
  storeBackground: (sourcePath: string) => cmd<string>("asset_store_background", { sourcePath }),
  saveBlockImage: (blockId: number, dataUrl: string) =>
    cmd<Block>("bridge_save_block_image", { blockId, dataUrl }),
  insertMedia: (pageId: number, sourcePath: string) =>
    cmd<Block>("bridge_insert_media", { pageId, sourcePath }),
  importHtml: (sourcePath: string) => cmd<Page>("bridge_import_html", { sourcePath }),
  copyPageAsRichText: (pageId: number) =>
    cmd<void>("bridge_copy_page_as_rich_text", { pageId }),
  exportHtml: (pageId: number, outputPath: string) =>
    cmd<string>("bridge_export_html", { pageId, outputPath }),
  exportAllHtml: (outputDir: string, stamp: string) =>
    cmd<[string, string[]]>("bridge_export_all_html", { outputDir, stamp }),
  exportPdf: (pageId: number, outputPath: string) =>
    cmd<string>("bridge_export_pdf", { pageId, outputPath }),
  exportDocx: (pageId: number, outputPath: string) =>
    cmd<string>("bridge_export_docx", { pageId, outputPath }),
  exportSlideshowTool: (pageId: number, outputPath: string) =>
    cmd<string>("bridge_export_slideshow_tool", { pageId, outputPath }),
  copyPageToClipboard: (pageId: number) =>
    cmd<void>("bridge_copy_page_to_clipboard", { pageId }),
};
