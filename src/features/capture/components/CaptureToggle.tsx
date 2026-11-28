import { useEffect } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import Button from "../../../shared/ui/Button";
import { useCaptureStore } from "../store";
import type { CaptureState } from "../types";

export default function CaptureToggle() {
  const { state, busy, refresh, toggle, setPaused, captureNow } = useCaptureStore();

  useEffect(() => {
    void refresh();
    let unlisten: (() => void) | undefined;
    void subscribe<CaptureState>(EVENTS.captureStateChanged, (payload) => {
      useCaptureStore.setState({ state: payload });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [refresh]);

  const label = !state.running
    ? "开启捕获"
    : state.paused
      ? "恢复捕获"
      : "暂停捕获";

  return (
    <div className="flex items-center gap-2">
      <span
        className={`h-2.5 w-2.5 rounded-full ${
          state.running && !state.paused ? "bg-emerald-500" : "bg-slate-300"
        }`}
      />
      <span className="mr-2 text-sm text-slate-600">
        {state.running ? (state.paused ? "已暂停" : "捕获中") : "未开启"}
      </span>
      <Button disabled={busy} onClick={() => void toggle()}>
        {label}
      </Button>
      {state.running && (
        <Button onClick={() => void setPaused(!state.paused)}>
          {state.paused ? "继续" : "暂停"}
        </Button>
      )}
      <Button onClick={() => void captureNow()} disabled={busy}>
        立即捕获
      </Button>
    </div>
  );
}
