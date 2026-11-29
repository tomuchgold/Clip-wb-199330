import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect } from "react";
import { bridgeApi } from "../features/bridge/api";
import CaptureToggle from "../features/capture/components/CaptureToggle";
import ClipboardHealth from "../features/capture/components/ClipboardHealth";
import ComposerCanvas from "../features/compose/components/ComposerCanvas";
import ComposeToolbar from "../features/compose/components/ComposeToolbar";
import PageList from "../features/compose/components/PageList";
import { useComposeStore } from "../features/compose/store";
import LibraryPanel from "../features/library/components/LibraryPanel";
import type { LibraryItem } from "../features/library/types";
import { platformApi } from "../features/platform/api";
import SettingsPanel from "../features/settings/components/SettingsPanel";
import { useToast } from "./providers";

function MainView() {
  const currentPageId = useComposeStore((s) => s.currentPageId);
  const loadPages = useComposeStore((s) => s.loadPages);
  const createPage = useComposeStore((s) => s.createPage);
  const refreshBlocks = useComposeStore((s) => s.refreshBlocks);
  const { showError } = useToast();

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  const handleInsert = async (item: LibraryItem) => {
    try {
      let pageId = currentPageId;
      if (!pageId) {
        const page = await createPage("未命名页面");
        pageId = page.id;
      }
      await bridgeApi.insertItemAsBlock(item.id, pageId);
      await refreshBlocks(pageId);
      await platformApi.openCompose();
    } catch (error) {
      showError(String(error));
    }
  };

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">clip199 · 素材库</h1>
        <div className="flex items-center gap-3">
          <CaptureToggle />
          <button
            className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700"
            onClick={() => void platformApi.openCompose()}
          >
            打开创作窗口
          </button>
        </div>
      </header>
      <SettingsPanel />
      <ClipboardHealth />
      <LibraryPanel onInsert={(item) => void handleInsert(item)} />
    </div>
  );
}

function ComposeView() {
  return (
    <div className="flex h-full flex-col">
      <ComposeToolbar />
      <div className="flex min-h-0 flex-1">
        <PageList />
        <ComposerCanvas />
      </div>
    </div>
  );
}

export default function Router() {
  const label = getCurrentWebviewWindow().label;
  return label === "compose" ? <ComposeView /> : <MainView />;
}
