import { useCallback, useEffect, useRef, useState } from "react";
import { bridgeApi } from "../../bridge/api";

type Tool = "pen" | "mosaic" | "rect" | "ellipse" | "arrow" | "text";

/** 画布上的文字对象：可以先摆位置、再落定 */
type TextObj = {
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  alpha: number;
};

const COLORS = ["#e03030", "#e08a00", "#2f8f5b", "#2f6fd0", "#111827", "#ffffff"];
const WIDTHS = [2, 4, 8, 16];
const FONTS = [18, 24, 32, 48];
const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const MAX_SIDE = 1800;

const TOOLS: { key: Tool; label: string; hint: string }[] = [
  { key: "pen", label: "画笔", hint: "自由涂画 / 标注" },
  { key: "mosaic", label: "马赛克", hint: "涂抹打码" },
  { key: "rect", label: "框选", hint: "拖出矩形框" },
  { key: "ellipse", label: "椭圆", hint: "拖出椭圆圈重点" },
  { key: "arrow", label: "箭头", hint: "拖出箭头指向" },
  { key: "text", label: "文字", hint: "点一下输入，可拖动摆位" },
];

function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * 图片编辑器：旋转 / 缩放查看 / 裁剪 / 画笔 / 马赛克 / 框选 / 文字标注。
 *
 * 底图通过 IPC 读成 data URL，画布不会被跨协议资源污染，
 * `toDataURL()` 永远可用——这是修掉 SecurityError 的关键。
 * 所有像素操作都在内存里做，保存时才落盘。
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
  const zoomRef = useRef(1);

  // 文字对象：先摆位，点别处或换工具时才"落定"进像素
  const [activeText, setActiveText] = useState<TextObj | null>(null);
  const activeTextRef = useRef<TextObj | null>(null);
  const textBaseRef = useRef<ImageData | null>(null);
  const textDragRef = useRef<{ dx: number; dy: number } | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [alpha, setAlpha] = useState(1);
  const [fontSize, setFontSize] = useState(FONTS[1]);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [angle, setAngle] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [crop, setCrop] = useState(false);

  const history = useRef<ImageData[]>([]);
  const future = useRef<ImageData[]>([]);
  const [histTick, setHistTick] = useState(0);

  const ctxOf = () => canvasRef.current?.getContext("2d", { willReadFrequently: true }) ?? null;

  /**
   * 历史步数按图片体积算：一张 1800×1800 的快照约 13MB，
   * 固定 40 步会吃掉几百兆内存，所以总量控制在 160MB 以内。
   */
  const maxHistory = () => {
    const canvas = canvasRef.current;
    if (!canvas) return 20;
    const per = Math.max(1, canvas.width * canvas.height * 4);
    return Math.max(6, Math.min(40, Math.floor((160 * 1024 * 1024) / per)));
  };

  const pushHistory = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const cap = maxHistory();
    while (history.current.length > cap) history.current.shift();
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
    // 有未落定的文字时，先落定再撤销，等于"撤销刚放下的这段字"
    if (activeTextRef.current) finishText();
    if (history.current.length === 0) return;
    const ctx = ctxOf();
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    future.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    restore(history.current.pop()!);
  };

  const redo = () => {
    if (future.current.length === 0) return;
    const ctx = ctxOf();
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    restore(future.current.pop()!);
  };

  const fontOf = (size: number) => `600 ${size}px system-ui, "PingFang SC", sans-serif`;

  /** 重画"底图 + 当前文字"：拖动文字时每次只做这一件事 */
  const drawActiveText = () => {
    const ctx = ctxOf();
    const base = textBaseRef.current;
    if (!ctx || !base) return;
    ctx.putImageData(base, 0, 0);
    const t = activeTextRef.current;
    if (!t) return;
    ctx.save();
    ctx.globalAlpha = t.alpha;
    ctx.fillStyle = t.color;
    ctx.font = fontOf(t.size);
    ctx.textBaseline = "top";
    ctx.fillText(t.text, t.x, t.y);
    ctx.restore();
  };

  /** 把文字落定进像素，并记一步历史 */
  const finishText = () => {
    const t = activeTextRef.current;
    if (!t) return;
    activeTextRef.current = null;
    setActiveText(null);
    textBaseRef.current = null;
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const cap = maxHistory();
    while (history.current.length > cap) history.current.shift();
    future.current = [];
    setHistTick((x) => x + 1);
  };

  /** 把输入条里的文字落到画布上，之后可以拖动摆位 */
  const placeDraft = () => {
    const at = draft;
    const text = draftText.trim();
    setDraft(null);
    setDraftText("");
    if (!at || !text) return;
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    textBaseRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const obj: TextObj = { text, x: at.x, y: at.y, size: fontSize, color, alpha };
    activeTextRef.current = obj;
    setActiveText(obj);
    drawActiveText();
  };

  useEffect(() => {
    angleRef.current = angle;
  }, [angle]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // 载入图片：一次 IPC 拿 data URL，随后全在内存像素上操作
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
          activeTextRef.current = null;
          textBaseRef.current = null;
          setActiveText(null);
          setAngle(0);
          setZoom(1);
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

  /** 屏幕坐标 → 画布像素：先除以缩放，再反向旋转（transform-origin 在中心） */
  const pointOf = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const rad = (-angleRef.current * Math.PI) / 180;
    const z = zoomRef.current || 1;
    const rx = (dx * Math.cos(rad) - dy * Math.sin(rad)) / z;
    const ry = (dx * Math.sin(rad) + dy * Math.cos(rad)) / z;
    return { x: canvas.width / 2 + rx, y: canvas.height / 2 + ry };
  };

  const strokeStyle = (ctx: CanvasRenderingContext2D) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = alpha;
  };

  /** 马赛克：把笔刷范围内的像素缩到很小再放大，形成色块 */
  const mosaicAt = (x: number, y: number) => {
    const canvas = canvasRef.current;
    const ctx = ctxOf();
    if (!canvas || !ctx) return;
    const r = Math.max(10, width * 4);
    const block = Math.max(6, width * 3);
    const sx = Math.max(0, Math.round(x - r));
    const sy = Math.max(0, Math.round(y - r));
    const sw = Math.min(canvas.width - sx, Math.round(r * 2));
    const sh = Math.min(canvas.height - sy, Math.round(r * 2));
    if (sw <= 0 || sh <= 0) return;

    const tmp = document.createElement("canvas");
    tmp.width = Math.max(1, Math.round(sw / block));
    tmp.height = Math.max(1, Math.round(sh / block));
    const tctx = tmp.getContext("2d");
    if (!tctx) return;
    tctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, sx, sy, sw, sh);
    ctx.imageSmoothingEnabled = true;
    ctx.restore();
  };

  const hitText = (t: TextObj, p: { x: number; y: number }) => {
    const ctx = ctxOf();
    if (!ctx) return false;
    ctx.save();
    ctx.font = fontOf(t.size);
    const w = ctx.measureText(t.text).width;
    ctx.restore();
    const h = t.size * 1.25;
    return p.x >= t.x - 6 && p.x <= t.x + w + 6 && p.y >= t.y - 6 && p.y <= t.y + h + 6;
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

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || busy || crop) return;
    const p = pointOf(e);

    if (tool === "text") {
      const cur = activeTextRef.current;
      // 点在已放下的文字上 → 直接拖
      if (cur && hitText(cur, p)) {
        textDragRef.current = { dx: p.x - cur.x, dy: p.y - cur.y };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (cur) finishText();
      // 不用 window.prompt：Tauri 的 WebView 里它未必实现，改成画布内的输入条
      setDraft({ x: p.x, y: p.y });
      setDraftText("");
      return;
    }

    // 其它工具：先把文字落定，再画
    if (activeTextRef.current) finishText();

    e.currentTarget.setPointerCapture(e.pointerId);
    pushHistory();
    const ctx = ctxOf();
    if (!ctx) return;
    strokeStyle(ctx);

    if (tool === "pen" || tool === "mosaic") {
      if (tool === "pen") {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + 0.1, p.y + 0.1);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        mosaicAt(p.x, p.y);
      }
      dragRef.current = p;
      return;
    }

    dragRef.current = p;
    canvasRef.current!.dataset.dragFrom = JSON.stringify(p);
    const prev = history.current[history.current.length - 1];
    if (prev) ctx.putImageData(prev, 0, 0);
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || busy || crop) return;
    const p = pointOf(e);

    // 拖文字
    if (tool === "text") {
      const drag = textDragRef.current;
      const cur = activeTextRef.current;
      if (drag && cur) {
        const next = { ...cur, x: p.x - drag.dx, y: p.y - drag.dy };
        activeTextRef.current = next;
        setActiveText(next);
        drawActiveText();
      }
      return;
    }

    if (!dragRef.current) return;

    if (tool === "pen") {
      const ctx = ctxOf();
      if (!ctx) return;
      strokeStyle(ctx);
      ctx.beginPath();
      ctx.moveTo(dragRef.current.x, dragRef.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      dragRef.current = p;
      return;
    }

    if (tool === "mosaic") {
      mosaicAt(p.x, p.y);
      dragRef.current = p;
      return;
    }

    const fromRaw = canvasRef.current!.dataset.dragFrom;
    if (!fromRaw) return;
    const from = JSON.parse(fromRaw) as { x: number; y: number };
    const ctx = ctxOf();
    const prev = history.current[history.current.length - 1];
    if (!ctx || !prev) return;
    // 每次移动先回到落笔前，避免拖出一堆残影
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
    ctx.globalAlpha = 1;
  };

  const onUp = () => {
    if (textDragRef.current) {
      textDragRef.current = null;
      return;
    }
    dragRef.current = null;
    if (canvasRef.current) delete canvasRef.current.dataset.dragFrom;
  };

  /** 裁剪：把画布换成一幅只含选区的新画布 */
  const applyCrop = (x: number, y: number, w: number, h: number) => {
    const canvas = canvasRef.current;
    if (!canvas || activeTextRef.current) return;
    const sx = Math.round(Math.min(x, x + w));
    const sy = Math.round(Math.min(y, y + h));
    const sw = Math.round(Math.abs(w));
    const sh = Math.round(Math.abs(h));
    if (sw < 8 || sh < 8) return;
    pushHistory();
    const out = document.createElement("canvas");
    out.width = Math.min(sw, Math.max(1, canvas.width - Math.max(0, sx)));
    out.height = Math.min(sh, Math.max(1, canvas.height - Math.max(0, sy)));
    out
      .getContext("2d")
      ?.drawImage(
        canvas,
        Math.max(0, sx),
        Math.max(0, sy),
        out.width,
        out.height,
        0,
        0,
        out.width,
        out.height,
      );
    canvas.width = out.width;
    canvas.height = out.height;
    ctxOf()?.drawImage(out, 0, 0);
    setCrop(false);
    setZoom(1);
  };

  const resetAll = () => {
    const canvas = canvasRef.current;
    const base = baseRef.current;
    if (!canvas || !base) return;
    if (activeTextRef.current) finishText();
    pushHistory();
    const scale = Math.min(1, MAX_SIDE / Math.max(base.naturalWidth, base.naturalHeight));
    canvas.width = Math.max(1, Math.round(base.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(base.naturalHeight * scale));
    const ctx = ctxOf();
    if (!ctx) return;
    ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
    setAngle(0);
    setZoom(1);
    setCrop(false);
  };

  const save = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    // 还没落定的文字，保存时一起烤进去
    if (activeTextRef.current) finishText();
    setBusy(true);
    setError(null);
    try {
      const deg = norm(angleRef.current);
      const out = document.createElement("canvas");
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
      // 最后一道保险：万一画布被污染，给人话而不是 SecurityError
      let dataUrl: string;
      try {
        dataUrl = out.toDataURL("image/png");
      } catch (err) {
        throw new Error(`画布导出被浏览器安全策略阻断（${String(err)}），请把这条发我。`);
      }
      await bridgeApi.saveBlockImage(blockId, dataUrl);
      onSaved();
      onClose();
    } catch (err) {
      setError(`保存失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  // 旋转后可视范围会变大，给容器留余量，避免被裁
  const rad = (angle * Math.PI) / 180;
  const cw = canvasRef.current?.width ?? 1;
  const ch = canvasRef.current?.height ?? 1;
  const bboxW = cw * Math.abs(Math.cos(rad)) + ch * Math.abs(Math.sin(rad));
  const bboxH = cw * Math.abs(Math.sin(rad)) + ch * Math.abs(Math.cos(rad));
  const padX = Math.max(16, ((bboxW - cw) / 2) * zoom + 16);
  const padY = Math.max(16, ((bboxH - ch) / 2) * zoom + 16);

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
            内存中编辑 · 标注 / 打码 / 框选 / 文字拖动 / 旋转 / 缩放 / 裁剪
          </span>
          <button
            className="ml-auto rounded px-2 py-1 text-xs text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        {/* 第一行：工具 + 颜色 + 粗细 */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] px-4 py-2">
          <div className="flex items-center gap-0.5 rounded-md bg-[var(--panel2)] p-0.5">
            {TOOLS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  if (activeTextRef.current) finishText();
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
                  onClick={() => {
                    setFontSize(f);
                    const cur = activeTextRef.current;
                    if (cur) {
                      const next = { ...cur, size: f };
                      activeTextRef.current = next;
                      setActiveText(next);
                      drawActiveText();
                    }
                  }}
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
        </div>

        {/* 第二行：透明度 + 旋转 + 缩放 + 裁剪 + 历史 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-4 py-2">
          <span className="text-[10px] text-[var(--dim)]">透明度</span>
          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={Math.round(alpha * 100)}
            onChange={(e) => setAlpha(Number(e.target.value) / 100)}
            className="h-1 w-20"
            title="标注 / 文字的透明度"
          />
          <span className="w-8 text-[10px] text-[var(--dim)]">{Math.round(alpha * 100)}%</span>

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          <button
            onClick={() => {
              if (activeTextRef.current) finishText();
              setAngle((a) => norm(a - 90));
            }}
            className="rounded border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
            title="逆时针 90°"
          >
            ↺ 90
          </button>
          <button
            onClick={() => {
              if (activeTextRef.current) finishText();
              setAngle((a) => norm(a + 90));
            }}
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
            className="h-1 w-20"
            title="任意角度（保存时烤进像素）"
          />
          <span className="w-8 text-[10px] text-[var(--dim)]">
            {Math.round(angle > 180 ? angle - 360 : angle)}°
          </span>

          <span className="mx-1 h-4 w-px bg-[var(--line)]" />

          <div className="flex items-center gap-1">
            <button
              onClick={() => setZoom((z) => clamp(z - 0.25, 0.25, 4))}
              className="rounded border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
              title="缩小查看"
            >
              −
            </button>
            <select
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="rounded border border-[var(--line)] bg-[var(--input)] px-1 py-1 text-[11px] text-[var(--text)] outline-none"
              title="缩放比例"
            >
              {ZOOMS.map((z) => (
                <option key={z} value={z}>
                  {Math.round(z * 100)}%
                </option>
              ))}
            </select>
            <button
              onClick={() => setZoom((z) => clamp(z + 0.25, 0.25, 4))}
              className="rounded border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--muted)] transition hover:bg-[var(--hover)]"
              title="放大查看"
            >
              ＋
            </button>
          </div>

          <button
            onClick={() => {
              if (activeTextRef.current) finishText();
              setCrop((v) => !v);
              setZoom(1);
            }}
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
              disabled={history.current.length === 0 && !activeText}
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
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[var(--panel2)]"
          style={{ padding: `${Math.round(padY)}px ${Math.round(padX)}px` }}
        >
          <div
            className="relative w-fit"
            style={{
              transform: `rotate(${angle}deg) scale(${zoom})`,
              transformOrigin: "center center",
              lineHeight: 0,
            }}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className={`block rounded border border-[var(--line)] bg-white shadow-sm ${
                tool === "text" && activeText ? "cursor-move" : "cursor-crosshair"
              }`}
              style={{ touchAction: "none" }}
            />
            {draft && (
              <div className="absolute inset-x-0 bottom-3 flex justify-center">
                <div className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-2 shadow-xl">
                  <span className="text-[11px] text-[var(--dim)]">文字</span>
                  <input
                    autoFocus
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        placeDraft();
                      }
                      if (e.key === "Escape") {
                        setDraft(null);
                        setDraftText("");
                      }
                    }}
                    placeholder="输入后回车，可用鼠标拖到任意位置"
                    className="w-64 rounded border border-[var(--line)] bg-[var(--input)] px-2 py-1 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    onClick={placeDraft}
                    className="rounded bg-[var(--accent)] px-2.5 py-1 text-[11px] text-[var(--on-accent)]"
                  >
                    放置
                  </button>
                  <button
                    onClick={() => {
                      setDraft(null);
                      setDraftText("");
                    }}
                    className="rounded border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            {crop && ready && !activeText && (
              <CropOverlay
                width={cw}
                height={ch}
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
 * 用百分比定位，旋转 / 缩放都不用重算。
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
      next.x = clamp(d.base.x + dx, 0, 1 - d.base.w);
      next.y = clamp(d.base.y + dy, 0, 1 - d.base.h);
    } else {
      if (d.mode.includes("w")) {
        const nx = clamp(d.base.x + dx, 0, d.base.x + d.base.w - 0.05);
        next.w = d.base.w + (d.base.x - nx);
        next.x = nx;
      }
      if (d.mode.includes("e")) {
        next.w = clamp(d.base.w + dx, 0.05, 1 - d.base.x);
      }
      if (d.mode.includes("n")) {
        const ny = clamp(d.base.y + dy, 0, d.base.y + d.base.h - 0.05);
        next.h = d.base.h + (d.base.y - ny);
        next.y = ny;
      }
      if (d.mode.includes("s")) {
        next.h = clamp(d.base.h + dy, 0.05, 1 - d.base.y);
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
