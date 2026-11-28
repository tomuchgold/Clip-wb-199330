import type { LibraryItem } from "../library/types";

export type CaptureState = {
  running: boolean;
  paused: boolean;
};

export type ClipboardCapturedPayload = {
  item: LibraryItem;
  duplicate: boolean;
};
