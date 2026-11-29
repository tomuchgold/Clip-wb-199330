import { cmd } from "../../shared/lib/ipc";
import type { LibraryItem } from "../library/types";
import type { CaptureDiagnostics, CaptureState, ClipboardProbe } from "./types";

export const captureApi = {
  start: () => cmd<CaptureState>("capture_start"),
  stop: () => cmd<CaptureState>("capture_stop"),
  pause: (paused: boolean) => cmd<CaptureState>("capture_pause", { paused }),
  status: () => cmd<CaptureState>("capture_status"),
  once: () => cmd<LibraryItem | null>("capture_once"),
  probe: () => cmd<ClipboardProbe>("capture_probe"),
  diagnostics: () => cmd<CaptureDiagnostics>("capture_diagnostics"),
};
