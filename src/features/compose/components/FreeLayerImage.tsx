import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { composeApi } from "../api";
import type { Block } from "../types";

type Box = { x: number; y: number; w: number };

/**
 * 自由层图片：脱离流式块序列，按绝对坐标摆在页面上。
 * 拖动图片本体改 x/y，拖右下角改宽度；z 为层级（负数沉到文字下面）。
 * 坐标、宽度、层级都写回数据库，HTML 导出按同一套绝对定位还原。
 */
export default function FreeLayerImage({
  block,
  onChanged,
  readonly = false,
}: {
  block: Block;
  onChanged: () => void;
  readonly?: boolean;
}) {
  const [box, setBox] = useState<Box>({
    x: block.posX,
    y: block.posY,
    w: block.posW || 360,
  });
  const [z, setZ] = useState(block.posZ);
  const [saving, setSaving] = useState(false);
  const boxRef = useRef(box);
  const zRef = useRef(z);
  const drag = useRef<{ mode: "move" | "resize"; sx: number; sy: number; ox: number; oy: number; ow: number } | null>(null);

  useEffect(() => {
    boxRef.current = box;
  }, [box]);
  useEffect(() => {
    zRef.current = z;
  }, [z]);
  useEffect(() => {
    setBox({ x: block.posX, y: block.posY, w: block.posW || 360 });
    setZ(block.posZ);
  }, [block.id, block.posX, block.posY, block.posW, block.posZ]);

  const save = (nextBox: Box, nextZ: number, free = true) => {
    setSaving(true);
    void composeApi
      .setFreeLayout(block.id, free, nextBox.x, nextBox.y, nextBox.w, nextZ)
      .then(onChanged)
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };

  const start = (mode: "move" | "resize", e: React.PointerEvent) => {
    if (readonly) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const b = boxRef.current;
    drag.current = { mode, sx: e.clientX, sy: e.clientY, ox: b.x, oy: b.y, ow: b.w };
  };

  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    e.preventDefault();
    const d = drag.current;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.mode === "move") {
      setBox({ ...boxRef.current, x: Math.max(0, d.ox + dx), y: Math.max(0, d.oy + dy) });
    } else {
      setBox({ ...boxRef.current, w: Math.max(120, d.ow + dx) });
    }
  };

  const finish = () => {
    if (!drag.current) return;
    drag.current = null;
    save(boxRef.current, zRef.current);
  };

  const shiftZ = (next: number) => {
    setZ(next);
    save(boxRef.current, next);
  };

  if (!block.imagePath) return null;

  return (
    <div
      data-free-block={block.id}
      className="group/free absolute rounded-md border-2 border-transparent transition-colors hover:border-[var(--accent)]"
      style={{
        left: box.x,
        top: box.y,
        width: box.w,
        // 流式文字层 z-index 为 0；自由层默认 z=0 → 10，负数可沉到文字下面
        zIndex: z + 10,
      }}
    >
      {!readonly && (
      <div className="flex items-center gap-1 rounded-t-sm bg-[var(--panel2)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] opacity-0 transition group-hover/free:opacity-100">
        <span
          className={drag.current ? "cursor-grabbing" : "cursor-move"}
          onPointerDown={(e) => start("move", e)}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          title="按住拖动，可放到页面任意位置"
        >
          ✥ 拖动
        </span>
        {!readonly && (
          <>
            <button className="rounded px-1 hover:bg-[var(--hover)] hover:text-[var(--head)]" onClick={() => shiftZ(50)} title="置顶">
              ⇈ 顶
            </button>
            <button className="rounded px-1 hover:bg-[var(--hover)] hover:text-[var(--head)]" onClick={() => shiftZ(zRef.current + 1)} title="上移一层">
              ↑
            </button>
            <button className="rounded px-1 hover:bg-[var(--hover)] hover:text-[var(--head)]" onClick={() => shiftZ(zRef.current - 1)} title="下移一层">
              ↓
            </button>
            <button className="rounded px-1 hover:bg-[var(--hover)] hover:text-[var(--head)]" onClick={() => shiftZ(-50)} title="置底（沉到文字下面）">
              ⇊ 底
            </button>
            <button
              className="rounded px-1 hover:bg-[var(--hover)] hover:text-[var(--head)]"
              onClick={() => save(boxRef.current, zRef.current, false)}
              title="回到流式排版"
            >
              归位
            </button>
            <button
              className="rounded px-1 text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              onClick={() => {
                void composeApi.deleteBlock(block.id).then(onChanged);
              }}
              title="删除此图片块"
            >
              删除
            </button>
          </>
        )}
        <span className="ml-auto font-mono">z={z}{saving ? " · 保存中" : ""}</span>
      </div>
      )}

      <img
        src={convertFileSrc(block.imagePath)}
        alt="自由层图片"
        draggable={false}
        className="block w-full rounded-sm border border-[var(--line)] bg-[var(--panel2)] object-contain shadow-lg"
        onPointerDown={(e) => start("move", e)}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      />

      {!readonly && (
        <div
          className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize rounded-sm border border-[var(--panel)] bg-[var(--accent)] opacity-0 transition group-hover/free:opacity-100"
          onPointerDown={(e) => start("resize", e)}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          title="拖动缩放宽度"
        />
      )}
    </div>
  );
}
