import type { LibraryItem } from "../library/types";

export type ClipboardProbe = {
  ok: boolean;
  kind: string;
  textPreview: string | null;
  textLength: number | null;
  imageSize: [number, number] | null;
  error: string | null;
  at: number;
};

export type CaptureDiagnostics = {
  alive: boolean;
  reads: number;
  captures: number;
  errors: number;
  skipped: number;
  lastError: string | null;
  lastCaptureAt: number | null;
  lastCaptureKind: string | null;
  lastProbe: ClipboardProbe | null;
};

export type CaptureState = {
  running: boolean;
  paused: boolean;
  diagnostics: CaptureDiagnostics;
};

export type ClipboardCapturedPayload = {
  item: LibraryItem;
  duplicate: boolean;
};
