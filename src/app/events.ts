import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export const EVENTS = {
  clipboardCaptured: "clipboard://captured",
  captureStateChanged: "capture://state-changed",
  libraryChanged: "library://changed",
  composeChanged: "compose://changed",
} as const;

export function subscribe<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<UnlistenFn> {
  return listen<T>(event, (e) => handler(e.payload));
}
