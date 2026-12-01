import { useRef } from "react";
import { parseTsv, stringifyTsv } from "../markdown";

/**
 * TSV 表格的真表格编辑视图（吸取参考项目 clib-177-lightvela 的做法）：
 * 单元格 contentEditable，点一下直接打字，不必记 Markdown 管道语法。
 * 内容仍以 TSV 文本存进块的 content_text，所以源码 / 导出 / 导入全都通用。
 */
export default function TsvTableEditor({
  text,
  onCommit,
  onEditSource,
}: {
  text: string;
  onCommit: (value: string) => void;
  onEditSource: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rows = parseTsv(text);

  /** 直接从 DOM 读回用户手改的内容，避免受控 contentEditable 抢光标 */
  const readRows = (): string[][] => {
    const trs = wrapRef.current?.querySelectorAll("tr") ?? [];
    return Array.from(trs).map((tr) =>
      Array.from(tr.querySelectorAll("th, td")).map((cell) => (cell.textContent ?? "").replace(/\n$/, "")),
    );
  };

  const commitRows = (next: string[][]) => onCommit(stringifyTsv(next));

  const addRow = () => {
    const next = readRows();
    const cols = next[0]?.length ?? 3;
    next.push(Array.from({ length: cols }, () => ""));
    commitRows(next);
  };

  const addCol = () => {
    commitRows(readRows().map((row) => [...row, ""]));
  };

  const cellClass =
    "border border-[var(--line)] px-2 py-1 outline-none transition focus:bg-[var(--input)] focus:ring-1 focus:ring-[var(--accent)]";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-[var(--dim)]">
        <button
          className="rounded border border-[var(--line)] px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          onClick={addRow}
        >
          ＋ 行
        </button>
        <button
          className="rounded border border-[var(--line)] px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          onClick={addCol}
        >
          ＋ 列
        </button>
        <button
          className="rounded border border-[var(--line)] px-1.5 py-0.5 transition hover:bg-[var(--hover)] hover:text-[var(--head)]"
          onClick={onEditSource}
          title="查看/编辑原始 TSV 文本"
        >
          源码
        </button>
        <span className="ml-1">点格子打字 · 支持整块粘贴 Excel 表格</span>
      </div>
      <div
        ref={wrapRef}
        className="overflow-x-auto rounded-md border border-[var(--line)]"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            commitRows(readRows());
          }
        }}
        onPaste={(e) => {
          const txt = e.clipboardData.getData("text/plain");
          // Excel / WPS 复制过来是 TSV，直接铺成表格，不要粘成一段带标签的富文本
          if (txt.includes("\t") || (txt.includes("\n") && txt.split("\n").length > 1)) {
            e.preventDefault();
            commitRows(parseTsv(txt.replace(/\r/g, "")));
          }
        }}
      >
        <table className="w-full border-collapse text-[13px]">
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) =>
                  i === 0 ? (
                    <th
                      key={j}
                      contentEditable
                      suppressContentEditableWarning
                      spellCheck={false}
                      className={`${cellClass} bg-[var(--panel2)] text-left font-semibold text-[var(--head)]`}
                    >
                      {cell}
                    </th>
                  ) : (
                    <td
                      key={j}
                      contentEditable
                      suppressContentEditableWarning
                      spellCheck={false}
                      className={`${cellClass} text-[var(--text)]`}
                    >
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
