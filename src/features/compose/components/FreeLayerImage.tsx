import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { markdownToHtml } from "../markdown";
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

  const behindText = z + 10 < 0;

  return (
    <>
      {/* 图片层：z 决定衬底 / 浮面。衬底时半透明，文字才压得住、看得清。 */}
      <div
        data-free-block={block.id}
        className="group/free absolute rounded-md border-2 border-transparent"
        style={{
          left: box.x,
          top: box.y,
          width: box.w,
          zIndex: z + 10,
        }}
      >
        <img
          src={convertFileSrc(block.imagePath)}
          alt="自由层图片"
          draggable={false}
          style={{ opacity: behindText ? 0.82 : 1 }}
          className="block w-full cursor-move rounded-sm border border-[var(--line)] bg-[var(--panel2)] object-contain shadow-lg"
          onPointerDown={(e) => start("move", e)}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
        />
        {/* 图文合并块进自由层时保留文字，避免旧数据文字消失 */}
        {block.contentText?.trim() && (
          <div
            className="md-preview mt-1 rounded-sm bg-[var(--panel)]/90 px-2 py-1 text-[13px] leading-6 text-[var(--text)]"
            dangerouslySetInnerHTML={{ __html: markdownToHtml(block.contentText) }}
          />
        )}
        {!readonly && (
          <div
            className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize rounded-sm border border-[var(--panel)] bg-[var(--accent)]"
            onPointerDown={(e) => start("resize", e)}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerCancel={finish}
            title="拖动缩放宽度"
          />
        )}
      </div>

      {/*
        工具栏独立成层，z-index 固定 60：即使图片沉到文字下方，
        控件仍浮在最上面，随时能把它拖回来 / 切回浮面。
      */}
      {!readonly && (
        <div
          className="absolute flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 text-[10px] text-[var(--dim)] shadow-lg"
          style={{ left: box.x, top: Math.max(0, box.y - 26), zIndex: 60 }}
        >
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
          <button
            className={`rounded px-1.5 py-0.5 hover:bg-[var(--hover)] hover:text-[var(--head)] ${!behindText ? "bg-[var(--accent)] text-white" : ""}`}
            onClick={() => shiftZ(20)}
            title="浮于文字上方：图片盖住文字"
          >
            ⬆ 字上方
          </button>
          <button
            className={`rounded px-1.5 py-0.5 hover:bg-[var(--hover)] hover:text-[var(--head)] ${behindText ? "bg-[var(--accent)] text-white" : ""}`}
            onClick={() => shiftZ(-20)}
            title="衬于文字下方：文字盖住图片，图片自动半透明"
          >
            ⬇ 字下方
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
          <span className="ml-auto font-mono">
            {behindText ? "字下" : "字上"}{saving ? " · 保存中" : ""}
          </span>
        </div>
      )}
    </>
  );
}
