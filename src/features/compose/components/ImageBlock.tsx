import { convertFileSrc } from "@tauri-apps/api/core";
import { useState } from "react";
import { bridgeApi } from "../../bridge/api";
import ImageEditor from "./ImageEditor";

const RATIOS = [
  { key: "original", label: "原图" },
  { key: "1:1", label: "1:1" },
  { key: "16:9", label: "16:9" },
  { key: "4:3", label: "4:3" },
  { key: "3:4", label: "3:4" },
];

export default function ImageBlock({
  path,
  blockId,
  onCropped,
}: {
  path: string | null;
  blockId: number;
  onCropped?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [painting, setPainting] = useState(false);

  if (!path) return <div className="text-sm text-[var(--dim)]">图片资源缺失</div>;

  const crop = async (ratio: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await bridgeApi.cropBlockImage(blockId, ratio);
      onCropped?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <img
        src={convertFileSrc(path)}
        alt="页面图片"
        draggable={false}
        className="max-h-[520px] w-full rounded-md border border-[var(--line)] bg-[var(--panel2)] object-contain"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => setPainting(true)}
          className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:border-[var(--accent)] hover:bg-[var(--hover)] hover:text-[var(--head)]"
          title="标注 / 框选 / 文字 / 旋转 / 裁剪（内存中编辑）"
        >
          编辑图片
        </button>
        <span className="mr-1 ml-1 text-[11px] text-[var(--dim)]">裁剪</span>
        {RATIOS.map((r) => (
          <button
            key={r.key}
            disabled={busy}
            onClick={() => void crop(r.key)}
            className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:border-[var(--accent)] hover:bg-[var(--hover)] hover:text-[var(--head)] disabled:opacity-50"
          >
            {r.label}
          </button>
        ))}
        {busy && <span className="text-[11px] text-[var(--accent)]">处理中…</span>}
        {error && <span className="text-[11px] text-[var(--danger)]">{error}</span>}
      </div>

      {painting && (
        <ImageEditor
          blockId={blockId}
          path={path}
          onClose={() => setPainting(false)}
          onSaved={() => onCropped?.()}
        />
      )}
    </div>
  );
}
