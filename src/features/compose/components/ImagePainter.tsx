import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { bridgeApi } from "../../bridge/api";

type Point = { x: number; y: number };
type Stroke = { color: string; width: number; points: Point[] };

const COLORS = ["#d93b3b", "#e08a00", "#2f8f5b", "#2f6fd0", "#111827", "#ffffff"];
const WIDTHS = [2, 4, 8, 16];
/** 画布最长边上限，避免超大图卡死 */
const MAX_SIDE = 1600;

/**
 * 图片画笔：在图上涂鸦 / 圈重点，保存后写成新的 PNG 覆盖到块上。
 * 只用 Canvas 2D，不引入额外依赖；每一笔都是一个 stroke，撤销就是弹栈。
 */
export default function ImagePainter({
  blockId,
  path,
  onClose,
  onSaved,
}: {
  blockId: number;
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef<Stroke | null>(null);

  const [ready, setReady] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redraw = useCallback((list: Stroke[]) => {
    const canvas = canvasRef.current;
    const base = baseRef.current;
    if (!canvas || !base) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of list) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.beginPath();
      const [first, ...rest] = stroke.points;
      ctx.moveTo(first.x, first.y);
      if (rest.length === 0) {
        ctx.lineTo(first.x + 0.1, first.y + 0.1);
      } else {
        for (const p of rest) ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }, []);

  // 载入图片并按比例设置画布尺寸
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      baseRef.current = img;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      setReady(true);
      requestAnimationFrame(() => redraw([]));
    };
    img.onerror = () => setError("图片加载失败");
    img.src = convertFileSrc(path);
  }, [path, redraw]);

  const pointOf = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke: Stroke = { color, width, points: [pointOf(e)] };
    drawingRef.current = stroke;
    redraw([...strokes, stroke]);
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = drawingRef.current;
    if (!stroke) return;
    stroke.points.push(pointOf(e));
    // 只补画最后一段，避免每帧全量重绘
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const n = stroke.points.length;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(stroke.points[n - 2].x, stroke.points[n - 2].y);
    ctx.lineTo(stroke.points[n - 1].x, stroke.points[n - 1].y);
    ctx.stroke();
  };

  const onUp = () => {
    const stroke = drawingRef.current;
    if (!stroke) return;
    drawingRef.current = null;
    // 点一下也要留下一个点
    if (stroke.points.length === 1) redraw([...strokes, stroke]);
    setStrokes((prev) => [...prev, stroke]);
  };

  const undo = () => {
    const next = strokes.slice(0, -1);
    setStrokes(next);
    redraw(next);
  };

  const clear = () => {
    setStrokes([]);
    redraw([]);
  };

  const save = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = canvas.toDataURL("image/png");
      await bridgeApi.saveBlockImage(blockId, dataUrl);
      onSaved();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-2.5">
          <span className="text-sm font-semibold text-[var(--head)]">画笔</span>
          <span className="text-[11px] text-[var(--dim)]">在图上圈重点，保存后替换原图</span>
          <button
            className="ml-auto rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-4 py-2">
          <div className="flex items-center gap-1">
            {COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                title={c}
                className={`h-5 w-5 rounded-full border transition ${
                  color === c
                    ? "border-[var(--head)] ring-2 ring-[var(--ring)]"
                    : "border-[var(--line)]"
                }`}
                style={{ background: c }}
              />
            ))}
          </div>
          <span className="mx-1 h-4 w-px bg-[var(--line)]" />
          <div className="flex items-center gap-1">
            {WIDTHS.map((w) => (
              <button
                key={w}
                onClick={() => setWidth(w)}
                className={`flex h-6 w-6 items-center justify-center rounded border text-[10px] transition ${
                  width === w
                    ? "border-[var(--accent)] bg-[var(--active)] text-[var(--head)]"
                    : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--hover)]"
                }`}
                title={`${w}px`}
              >
                <span
                  className="rounded-full bg-[var(--head)]"
                  style={{ width: Math.min(w, 12), height: Math.min(w, 12) }}
                />
              </button>
            ))}
          </div>
          <span className="mx-1 h-4 w-px bg-[var(--line)]" />
          <button
            onClick={undo}
            disabled={strokes.length === 0}
            className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)] disabled:opacity-40"
          >
            撤销
          </button>
          <button
            onClick={clear}
            disabled={strokes.length === 0}
            className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)] disabled:opacity-40"
          >
            清空
          </button>
          <div className="ml-auto flex items-center gap-2">
            {error && <span className="text-[11px] text-[var(--danger)]">{error}</span>}
            <button
              onClick={() => void save()}
              disabled={busy}
              className="rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-[var(--panel2)] p-4">
          <canvas
            ref={canvasRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="mx-auto block max-w-full cursor-crosshair rounded border border-[var(--line)] bg-white shadow-sm"
            style={{ touchAction: "none" }}
          />
        </div>
      </div>
    </div>
  );
}
