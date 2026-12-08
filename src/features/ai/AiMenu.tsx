import { useEffect, useState } from "react";
import Modal from "../../shared/ui/Modal";
import { aiApi } from "./api";
import { loadAiConfig } from "./settings";
import { AI_ACTIONS, isConfigured, providerPreset, type AiActionKey, type AiConfig } from "./types";

/**
 * 选区 AI：给定选区文本，弹出动作菜单 → 调 AI → 结果可复制/插入/替换。
 * 由 TextBlock 的工具条按钮触发，不常驻，关闭即卸载。
 */
export default function AiMenu({
  selection,
  onClose,
  onApply,
}: {
  selection: string;
  onClose: () => void;
  /** 把结果应用回文本块：mode=replace 替换选区，insert 插入到选区之后 */
  onApply: (text: string, mode: "replace" | "insert") => void;
}) {
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const [busy, setBusy] = useState<AiActionKey | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [custom, setCustom] = useState("");

  useEffect(() => {
    void loadAiConfig().then(setCfg);
  }, []);

  const configured = Boolean(cfg && isConfigured(cfg));
  const activeName = cfg ? providerPreset(cfg.active).name : "AI";

  const run = async (action: AiActionKey) => {
    if (!cfg) return;
    setBusy(action);
    setError("");
    setResult(null);
    try {
      const out = await aiApi.run(action, selection, cfg, custom);
      setResult(out.content);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
    } catch {
      // WebView 未必给剪贴板权限：退化为选中文本让用户手动复制
      setError("自动复制失败，请手动选中结果复制");
    }
  };

  return (
    <Modal open title="AI 处理选区" onClose={onClose}>
      <div className="flex max-h-[70vh] flex-col gap-3 text-sm">
        <div className="flex items-center justify-between text-xs text-[var(--dim)]">
          <span>当前服务商</span>
          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
            {activeName}
          </span>
        </div>
        <div className="max-h-24 overflow-y-auto rounded-md bg-[var(--input)] px-2 py-1.5 text-xs text-[var(--dim)]">
          {selection.trim() || "（未选中文字，将处理当前块内容）"}
        </div>

        {!configured && (
          <p className="rounded-md bg-[var(--accent-soft)] px-2 py-1.5 text-xs text-[var(--accent)]">
            尚未配置 AI。请点顶栏的 ✦ AI 按钮，选择服务商并填写 Key 和模型。
          </p>
        )}

        {result === null && (
          <>
            <div className="flex flex-wrap gap-2">
              {AI_ACTIONS.map((a) => (
                <button
                  key={a.key}
                  disabled={!configured || busy !== null}
                  onClick={() => void run(a.key)}
                  className="rounded-md border border-[var(--line)] px-2.5 py-1.5 transition hover:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy === a.key ? "处理中…" : a.label}
                </button>
              ))}
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-[var(--dim)]">自定义指令（选「自定义指令」时生效）</span>
              <input
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="例如：改写成正式公文语气"
                className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </label>
          </>
        )}

        {error && <p className="whitespace-pre-wrap text-xs text-red-500">{error}</p>}

        {result !== null && (
          <>
            <textarea
              readOnly
              value={result}
              className="max-h-64 min-h-32 w-full resize-y rounded-md border border-[var(--line)] bg-[var(--input)] p-2 text-sm leading-6 outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void copy()} className="rounded-md border border-[var(--line)] px-3 py-1.5">
                复制
              </button>
              <button
                onClick={() => onApply(result, "insert")}
                className="rounded-md border border-[var(--line)] px-3 py-1.5"
              >
                插入光标处
              </button>
              <button
                onClick={() => onApply(result, "replace")}
                className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-white"
              >
                替换选中
              </button>
              <button onClick={() => setResult(null)} className="rounded-md border border-[var(--line)] px-3 py-1.5">
                返回
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
