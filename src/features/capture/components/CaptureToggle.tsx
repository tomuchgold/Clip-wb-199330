import { useEffect } from "react";
import { subscribe, EVENTS } from "../../../app/events";
import Button from "../../../shared/ui/Button";
import { useCaptureStore } from "../store";
import type { CaptureState } from "../types";

export default function CaptureToggle({ compact = false }: { compact?: boolean }) {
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

  const statusText = !state.running ? "未开启" : state.paused ? "已暂停" : "捕获中";
  const dotClass =
    state.running && !state.paused ? "bg-[var(--green)]" : "bg-[var(--dim)]";

  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${dotClass}`} />
        <span className="text-xs text-[var(--muted)]">{statusText}</span>
        {!state.running ? (
          <button
            disabled={busy}
            onClick={() => void toggle()}
            className="rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)] disabled:opacity-50"
          >
            开启
          </button>
        ) : (
          <button
            onClick={() => void setPaused(!state.paused)}
            className="rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          >
            {state.paused ? "恢复" : "暂停"}
          </button>
        )}
      </div>
    );
  }

  const label = !state.running ? "开启捕获" : state.paused ? "恢复捕获" : "暂停捕获";

  return (
    <div className="flex items-center gap-2">
      <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
      <span className="mr-2 text-sm text-[var(--muted)]">{statusText}</span>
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
