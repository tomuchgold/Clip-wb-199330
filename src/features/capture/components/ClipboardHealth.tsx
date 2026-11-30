import { useEffect, useState } from "react";
import { captureApi } from "../api";
import type { CaptureDiagnostics, ClipboardProbe } from "../types";

const EMPTY: CaptureDiagnostics = {
  alive: false,
  reads: 0,
  captures: 0,
  errors: 0,
  skipped: 0,
  lastError: null,
  lastCaptureAt: null,
  lastCaptureKind: null,
  lastProbe: null,
};

function describeProbe(probe: ClipboardProbe): string {
  if (!probe.ok) return `读取失败：${probe.error ?? "未知错误"}`;
  switch (probe.kind) {
    case "text":
      return `文本 ${probe.textLength ?? 0} 字 · "${probe.textPreview ?? ""}${
        (probe.textLength ?? 0) > 200 ? "…" : ""
      }"`;
    case "image":
      return `图片 ${probe.imageSize?.[0] ?? 0}×${probe.imageSize?.[1] ?? 0}`;
    case "empty":
      return "系统剪贴板当前为空（正常，复制任意内容后再测）";
    default:
      return probe.kind;
  }
}

export default function ClipboardHealth() {
  const [diag, setDiag] = useState<CaptureDiagnostics>(EMPTY);
  const [probe, setProbe] = useState<ClipboardProbe | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    void captureApi.diagnostics().then(setDiag).catch(() => undefined);
  };

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, []);

  const runProbe = async () => {
    setBusy(true);
    try {
      const result = await captureApi.probe();
      setProbe(result);
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const healthy = diag.alive && diag.errors === 0;

  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] px-4 py-3 text-sm shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <span
          className={`h-2.5 w-2.5 rounded-full ${
            healthy ? "bg-[var(--green)]" : diag.alive ? "bg-[var(--gold)]" : "bg-[var(--dim)]"
          }`}
        />
        <span className="font-semibold text-[var(--head)]">剪贴板自检</span>
        <span className="text-xs text-[var(--muted)]">
          {diag.alive ? "捕获线程运行中" : "捕获线程未运行"}
        </span>
        <button
          className="ml-auto rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          onClick={() => void runProbe()}
          disabled={busy}
        >
          {busy ? "读取中…" : "读取系统剪贴板测试"}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-[var(--muted)] sm:grid-cols-5">
        <div>读取次数：<span className="font-mono text-[var(--head)]">{diag.reads}</span></div>
        <div>入库条数：<span className="font-mono text-[var(--head)]">{diag.captures}</span></div>
        <div>跳过重复：<span className="font-mono text-[var(--head)]">{diag.skipped}</span></div>
        <div>错误次数：<span className={`font-mono ${diag.errors ? "text-[var(--danger)]" : "text-[var(--head)]"}`}>{diag.errors}</span></div>
        <div>
          最近捕获：
          <span className="font-mono text-[var(--head)]">
            {diag.lastCaptureAt ? new Date(diag.lastCaptureAt).toLocaleTimeString() : "—"}
          </span>
        </div>
      </div>

      {diag.lastError && (
        <div className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
          最近错误：{diag.lastError}
        </div>
      )}
      {(probe ?? diag.lastProbe) && (
        <div className="mt-2 rounded bg-[var(--green-bg)] px-2 py-1 text-xs text-[var(--green)]">
          系统剪贴板：{describeProbe(probe ?? diag.lastProbe!)}
        </div>
      )}
      <div className="mt-2 text-[11px] leading-4 text-[var(--dim)]">
        此面板直接读取 Windows 系统剪贴板（与 Word / 微信共用同一份数据）。若读取到内容说明剪贴板已打通；复制任意文字或图片后再点“读取测试”即可验证。
      </div>
    </section>
  );
}
