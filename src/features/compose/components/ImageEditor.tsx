import { useCallback, useEffect, useRef, useState } from "react";
import { bridgeApi } from "../../bridge/api";

type Tool = "pen" | "rect" | "ellipse" | "arrow" | "text";

const COLORS = ["#e03030", "#e08a00", "#2f8f5b", "#2f6fd0", "#111827", "#ffffff"];
const WIDTHS = [2, 4, 8, 16];
const FONTS = [18, 24, 32, 48];
const MAX_SIDE = 1800;

const TOOLS: { key: Tool; label: string; hint: string }[] = [
  { key: "pen", label: "画笔", hint: "自由涂画 / 标注" },
  { key: "rect", label: "框选", hint: "拖出矩形框" },
  { key: "ellipse", label: "椭圆", hint: "拖出椭圆圈重点" },
  { key: "arrow", label: "箭头", hint: "拖出箭头指向" },
  { key: "text", label: "文字", hint: "点一下输入文字" },
];

/** 把旋转角度归一化到 [0, 360) */
function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * 图片编辑器：旋转 / 裁剪 / 画笔 / 框选 / 文字标注，全在内存里跑。
 *
 * 关键点：底图通过 IPC 读成 data URL，画布不会被跨协议资源污染，
 * 所以 `toDataURL()` 永远能导出，不用装二次处理。
 */
export default function ImageEditor({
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
  const viewRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const angleRef = useRef(0);
  const pendingText = useRef<{ x: number; y: number } | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fontSize, setFontSize] = useState(FONTS[1]);

  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [angle, setAngle] = useState(0);
  const [crop, setCrop] = useState(false);

  // 历史：每一步保存一份快照，撤销 / 重做都靠它
  const history = useRef<ImageData[]>([]);
  const future = useRef<ImageData[]>([]);
  const [histTick, setHistTick] = useState(0);

  const ctxOf = () => canvasRef.current?.getContext("2d", { willReadFrequently: true }) ?? null;

  const pushHistory = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (history.current.length > 40) history.current.shift();
    future.current = [];
    setHistTick((t) => t + 1);
  }, []);

  const restore = (img: ImageData) => {
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    if (canvas.width !== img.width || canvas.height !== img.height) {
      canvas.width = img.width;
      canvas.height = img.height;
    }
    ctx.putImageData(img, 0, 0);
    setHistTick((t) => t + 1);
  };

  const undo = () => {
    if (history.current.length === 0) return;
    const ctx = ctxOf();
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    future.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const prev = history.current.pop()!;
    restore(prev);
  };

  const redo = () => {
    if (future.current.length === 0) return;
    const ctx = ctxOf();
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const next = future.current.pop()!;
    restore(next);
  };

  // 载入图片：一次 IPC 拿到 data URL，随后所有操作都是内存里的像素
  useEffect(() => {
    let alive = true;
    setReady(false);
    setError(null);
    void bridgeApi
      .readAssetDataUrl(path)
      .then((dataUrl) => {
        const img = new Image();
        img.onload = () => {
          if (!alive) return;
          baseRef.current = img;
          const canvas = canvasRef.current;
          if (!canvas) return;
          const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = ctxOf();
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          history.current = [];
          future.current = [];
          setHistTick((t) => t + 1);
          setReady(true);
        };
        img.onerror = () => alive && setError("图片解码失败");
        img.src = dataUrl;
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // 旋转：只记原始角度，渲染时做预览位移，保存前一次性烤进像素
  useEffect(() => {
    angleRef.current = angle;
    const canvas = canvasRef.current;
    const view = viewRef.current;
    if (!canvas || !view) return;
    const rad = (angle * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const w = canvas.width * cos + canvas.height * sin;
    const h = canvas.width * sin + canvas.height * cos;
    const boxW = Math.max(1, canvas.width);
    const boxH = Math.max(1, canvas.height);
    // 让旋转后的包围盒居中显示，不裁到边
    const padX = Math.max(0, (w - boxW) / 2);
    const padY = Math.max(0, (h - boxH) / 2);
    canvas.style.transform = angle ? `rotate(${angle}deg)` : "";
    view.style.padding = `${padY + 8}px ${padX + 8}px`;
  }, [angle, ready]);

  const pointOf = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    // rect 已含旋转，按比例映射回像素坐标
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  /** 旋转中的画布，指针坐标要反向转一次才能对上像素 */
  const toPixel = (p: { x: number; y: number }) => {
    const canvas = canvasRef.current!;
    const rad = (-angleRef.current * Math.PI) / 180;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const dx = p.x - cx;
    const dy = p.y - cy;
    return {
      x: cx + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: cy + dx * Math.sin(rad) + dy * Math.cos(rad),
    };
  };

  const strokeStyle = (ctx: CanvasRenderingContext2D) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || busy) return;
    if (crop) return; // 裁剪靠拖拽选框上的把手
    const raw = pointOf(e);
    const p = toPixel(raw);

    if (tool === "text") {
      pendingText.current = raw;
      const text = window.prompt("输入文字");
      pendingText.current = null;
      if (!text) return;
      pushHistory();
      const ctx = ctxOf();
      if (!ctx) return;
      ctx.font = `600 ${fontSize}px system-ui, "PingFang SC", sans-serif`;
      ctx.fillStyle = color;
      ctx.textBaseline = "top";
      ctx.fillText(text, p.x, p.y);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    pushHistory();
    const ctx = ctxOf();
    if (!ctx) return;
    strokeStyle(ctx);
    if (tool === "pen") {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + 0.1, p.y + 0.1);
      ctx.stroke();
    }
    dragRef.current = p;
    // 框选 / 椭圆 / 箭头：拖拽过程用浮层预览，松手才落像素
    if (tool !== "pen") {
      const prev = history.current[history.current.length - 1];
      canvasRef.current!.dataset.dragFrom = JSON.stringify(p);
      if (prev) ctx.putImageData(prev, 0, 0);
    }
  };

  const drawArrow = (
    ctx: CanvasRenderingContext2D,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    const head = Math.max(12, width * 4);
    const ang = Math.atan2(to.y - from.y, to.x - from.x);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - head * Math.cos(ang - Math.PI / 7), to.y - head * Math.sin(ang - Math.PI / 7));
    ctx.lineTo(to.x - head * Math.cos(ang + Math.PI / 7), to.y - head * Math.sin(ang + Math.PI / 7));
    ctx.closePath();
    ctx.fill();
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || busy || crop) return;
    const raw = pointOf(e);
    const p = toPixel(raw);

    if (tool === "pen") {
      if (!dragRef.current) return;
      const ctx = ctxOf();
      if (!ctx) return;
      strokeStyle(ctx);
      ctx.beginPath();
      ctx.moveTo(dragRef.current.x, dragRef.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      dragRef.current = p;
      return;
    }

    if (tool === "rect" || tool === "ellipse" || tool === "arrow") {
      const fromRaw = canvasRef.current!.dataset.dragFrom;
      if (!fromRaw) return;
      const from = toPixel(JSON.parse(fromRaw) as { x: number; y: number });
      const ctx = ctxOf();
      const prev = history.current[history.current.length - 1];
      if (!ctx || !prev) return;
      // 每次移动都先回到落笔前的状态再画，避免拖出一堆残影
      ctx.putImageData(prev, 0, 0);
      strokeStyle(ctx);
      if (tool === "rect") {
        ctx.strokeRect(from.x, from.y, p.x - from.x, p.y - from.y);
      } else if (tool === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(
          (from.x + p.x) / 2,
          (from.y + p.y) / 2,
          Math.abs(p.x - from.x) / 2,
          Math.abs(p.y - from.y) / 2,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      } else {
        drawArrow(ctx, from, p);
      }
    }
  };

  const onUp = () => {
    dragRef.current = null;
    if (canvasRef.current) delete canvasRef.current.dataset.dragFrom;
  };

  /** 裁剪：把画布换成一幅只含选区的新画布 */
  const applyCrop = (x: number, y: number, w: number, h: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sx = Math.round(Math.min(x, x + w));
    const sy = Math.round(Math.min(y, y + h));
    const sw = Math.round(Math.abs(w));
    const sh = Math.round(Math.abs(h));
    if (sw < 8 || sh < 8) return;
    pushHistory();
    const out = document.createElement("canvas");
    out.width = Math.min(sw, canvas.width - Math.max(0, sx));
    out.height = Math.min(sh, canvas.height - Math.max(0, sy));
    out
      .getContext("2d")
      ?.drawImage(canvas, Math.max(0, sx), Math.max(0, sy), out.width, out.height, 0, 0, out.width, out.height);
    canvas.width = out.width;
    canvas.height = out.height;
    ctxOf()?.drawImage(out, 0, 0);
    setCrop(false);
  };

  const resetAll = () => {
    const canvas = canvasRef.current;
    const base = baseRef.current;
    if (!canvas || !base) return;
    pushHistory();
    const scale = Math.min(1, MAX_SIDE / Math.max(base.naturalWidth, base.naturalHeight));
    canvas.width = Math.max(1, Math.round(base.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(base.naturalHeight * scale));
    const ctx = ctxOf();
    if (!ctx) return;
    ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
    setAngle(0);
    setCrop(false);
  };

  const save = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setBusy(true);
    setError(null);
    try {
      // 旋转在保存时一次烤进像素，预览角度不参与导出
      const out = document.createElement("canvas");
      const deg = norm(angleRef.current);
      if (deg === 0) {
        out.width = canvas.width;
        out.height = canvas.height;
        out.getContext("2d")?.drawImage(canvas, 0, 0);
      } else {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.abs(Math.cos(rad));
        const sin = Math.abs(Math.sin(rad));
        out.width = Math.max(1, Math.round(canvas.width * cos + canvas.height * sin));
        out.height = Math.max(1, Math.round(canvas.width * sin + canvas.height * cos));
        const ctx = out.getContext("2d");
        if (!ctx) throw new Error("画布创建失败");
        ctx.translate(out.width / 2, out.height / 2);
        ctx.rotate(rad);
        ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
      }
      // 最后一道保险：画布若被跨域资源污染，这里会直接给出人话而不是 SecurityError
      let dataUrl: string;
      try {
        dataUrl = out.toDataURL("image/png");
      } catch (e) {
        throw new Error(
          `画布导出被浏览器安全策略阻断（${String(e)}）。图片已改为内存读取，请把这张报错发我。`,
        );
      }
      await bridgeApi.saveBlockImage(blockId, dataUrl);
      onSaved();
      onClose();
    } catch (e) {
      setError(`保存失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-2.5">
          <span className="text-sm font-semibold text-[var(--head)]">图片编辑</span>
          <span className="text-[11px] text-[var(--dim)]">
            内存中编辑 · 标注 / 框选 / 文字 / 旋转 / 裁剪
          </span>
          <button
            className="ml-auto rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        {/* 工具条：一行放得下，优先级从左到右 */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] px-4 py-2">
          <div className="flex items-center gap-0.5 rounded-md bg-[var(--panel2)] p-0.5">
            {TOOLS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTool(t.key);
                  setCrop(false);
                }}
                title={t.hint}
                className={`rounded px-2 py-1 text-[11px] transition ${
                  tool === t.key && !crop
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--head)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          <div className="flex items-center gap-1">
            {COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                title={c}
                className={`h-[18px] w-[18px] rounded-full border transition ${
                  color === c
                    ? "border-[var(--head)] ring-2 ring-[var(--ring)]"
                    : "border-[var(--line)]"
                }`}
                style={{ background: c }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1">
            {WIDTHS.map((w) => (
              <button
                key={w}
                onClick={() => setWidth(w)}
                className={`flex h-6 w-6 items-center justify-center rounded border transition ${
                  width === w
                    ? "border-[var(--accent)] bg-[var(--active)]"
                    : "border-[var(--line)] hover:bg-[var(--hover)]"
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

          {tool === "text" && (
            <div className="flex items-center gap-1">
              {FONTS.map((f) => (
                <button
                  key={f}
                  onClick={() => setFontSize(f)}
                  className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                    fontSize === f
                      ? "border-[var(--accent)] bg-[var(--active)] text-[var(--head)]"
                      : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--hover)]"
                  }`}
                  title={`字号 ${f}`}
                >
                  {f}
                </button>
              ))}
            </div>
          )}

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          <div className="flex items-center gap-1">
            <button
              onClick={() => setAngle((a) => norm(a - 90))}
              className="rounded border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
              title="逆时针 90°"
            >
              ↺ 90
            </button>
            <button
              onClick={() => setAngle((a) => norm(a + 90))}
              className="rounded border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
              title="顺时针 90°"
            >
              ↻ 90
            </button>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={angle > 180 ? angle - 360 : angle}
              onChange={(e) => setAngle(norm(Number(e.target.value)))}
              className="h-1 w-24"
              title="任意角度"
            />
            <span className="w-9 text-right text-[10px] text-[var(--dim)]">
              {Math.round(angle > 180 ? angle - 360 : angle)}°
            </span>
          </div>

          <button
            onClick={() => setCrop((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] transition ${
              crop
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                : "border-[var(--line)] text-[var(--muted)] hover:bg-[var(--hover)]"
            }`}
            title="拖出裁剪框，再点应用"
          >
            裁剪
          </button>

          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={undo}
              disabled={history.current.length === 0}
              className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)] disabled:opacity-40"
              data-tick={histTick}
            >
              撤销
            </button>
            <button
              onClick={redo}
              disabled={future.current.length === 0}
              className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)] disabled:opacity-40"
            >
              重做
            </button>
            <button
              onClick={resetAll}
              className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
            >
              复原
            </button>
            <button
              onClick={() => void save()}
              disabled={busy || !ready}
              className="rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </div>

        {error && (
          <div className="border-b border-[var(--line)] bg-[var(--danger-bg)] px-4 py-1.5 text-[11px] text-[var(--danger)]">
            {error}
          </div>
        )}

        <div
          ref={viewRef}
          className="min-h-0 flex-1 overflow-auto bg-[var(--panel2)] p-3"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="relative mx-auto w-fit" style={{ lineHeight: 0 }}>
            <canvas
              ref={canvasRef}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className="block max-w-full cursor-crosshair rounded border border-[var(--line)] bg-white shadow-sm transition-transform"
              style={{ touchAction: "none" }}
            />
            {crop && ready && (
              <CropOverlay
                width={canvasRef.current?.width ?? 1}
                height={canvasRef.current?.height ?? 1}
                onApply={applyCrop}
                onCancel={() => setCrop(false)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 裁剪选框：可拖动、四角可缩放，点「应用」把选区留下。
 * 用百分比定位，所以画布宽度变化（旋转、缩放）也不用重算。
 */
function CropOverlay({
  width,
  height,
  onApply,
  onCancel,
}: {
  width: number;
  height: number;
  onApply: (x: number, y: number, w: number, h: number) => void;
  onCancel: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
  const drag = useRef<{
    mode: "move" | "nw" | "ne" | "sw" | "se";
    sx: number;
    sy: number;
    base: { x: number; y: number; w: number; h: number };
  } | null>(null);

  const onPointerDown = (mode: "move" | "nw" | "ne" | "sw" | "se", e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, base: rect };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const box = boxRef.current;
    if (!d || !box) return;
    const rectPx = box.getBoundingClientRect();
    const dx = (e.clientX - d.sx) / rectPx.width;
    const dy = (e.clientY - d.sy) / rectPx.height;
    const next = { ...d.base };
    if (d.mode === "move") {
      next.x = Math.min(Math.max(0, d.base.x + dx), 1 - d.base.w);
      next.y = Math.min(Math.max(0, d.base.y + dy), 1 - d.base.h);
    } else {
      if (d.mode.includes("w")) {
        const nx = Math.min(Math.max(0, d.base.x + dx), d.base.x + d.base.w - 0.05);
        next.w = d.base.w + (d.base.x - nx);
        next.x = nx;
      }
      if (d.mode.includes("e")) {
        next.w = Math.min(1 - d.base.x, Math.max(0.05, d.base.w + dx));
      }
      if (d.mode.includes("n")) {
        const ny = Math.min(Math.max(0, d.base.y + dy), d.base.y + d.base.h - 0.05);
        next.h = d.base.h + (d.base.y - ny);
        next.y = ny;
      }
      if (d.mode.includes("s")) {
        next.h = Math.min(1 - d.base.y, Math.max(0.05, d.base.h + dy));
      }
    }
    setRect(next);
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  return (
    <div
      ref={boxRef}
      className="absolute inset-0 select-none"
      style={{ lineHeight: 1.2 }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <div
        className="absolute cursor-move border-2 border-dashed border-[var(--accent)] bg-black/10"
        style={{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
        }}
        onPointerDown={(e) => onPointerDown("move", e)}
      >
        {(["nw", "ne", "sw", "se"] as const).map((corner) => (
          <span
            key={corner}
            onPointerDown={(e) => onPointerDown(corner, e)}
            className="absolute h-2.5 w-2.5 rounded-sm border border-[var(--accent)] bg-white"
            style={{
              left: corner.includes("w") ? -6 : undefined,
              right: corner.includes("e") ? -6 : undefined,
              top: corner.includes("n") ? -6 : undefined,
              bottom: corner.includes("s") ? -6 : undefined,
              cursor: `${corner}-resize`,
            }}
          />
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-2 flex items-center justify-center gap-2">
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onApply(rect.x * width, rect.y * height, rect.w * width, rect.h * height)}
          className="rounded bg-[var(--accent)] px-2.5 py-1 text-[11px] text-[var(--on-accent)] shadow"
        >
          应用裁剪
        </button>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onCancel}
          className="rounded border border-[var(--line)] bg-[var(--panel)] px-2.5 py-1 text-[11px] text-[var(--muted)] shadow"
        >
          取消
        </button>
      </div>
    </div>
  );
}
