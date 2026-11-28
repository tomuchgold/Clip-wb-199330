import { useEffect } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import { useLibraryStore } from "../store";
import type { ClipboardCapturedPayload } from "../../capture/types";

export function useLibraryEvents() {
  const refresh = useLibraryStore((s) => s.refresh);

  useEffect(() => {
    void refresh();
    const cleanups: Array<() => void> = [];
    void subscribe<void>(EVENTS.libraryChanged, () => void refresh()).then((fn) =>
      cleanups.push(fn),
    );
    void subscribe<ClipboardCapturedPayload>(EVENTS.clipboardCaptured, () => void refresh()).then(
      (fn) => cleanups.push(fn),
    );
    return () => cleanups.forEach((fn) => fn());
  }, [refresh]);
}
