import { useEffect, useRef, useState } from "react";
import Modal from "../../shared/ui/Modal";
import { exportAiConfig, loadAiConfig, parseAiConfig, saveAiConfig } from "./settings";
import { DEFAULT_AI_CONFIG, type AiConfig } from "./types";

export default function AiSettingsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [cfg, setCfg] = useState<AiConfig>({ ...DEFAULT_AI_CONFIG });
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadAiConfig().then(setCfg);
    setMsg("");
  }, [open]);

  const save = async () => {
    try {
      await saveAiConfig(cfg);
      setMsg("已保存到本机");
    } catch (e) {
      setMsg(`保存失败：${String(e)}`);
    }
  };

  const doExport = () => {
    const text = exportAiConfig(cfg);
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clip-ai-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg("配置已导出（注意：文件含 API Key，请妥善保管）");
  };

  const doImport = async (file: File) => {
    try {
      const text = await file.text();
      const next = parseAiConfig(text);
      setCfg(next);
      await saveAiConfig(next);
      setMsg("配置已导入并保存");
    } catch (e) {
      setMsg(`导入失败：${String(e)}`);
    }
  };

  const patch = (key: keyof AiConfig, value: string | number) =>
    setCfg((c) => ({ ...c, [key]: value }));

  return (
    <Modal open={open} title="AI 设置（OpenAI 兼容接口）" onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">Base URL（结尾可带 /v1）</span>
          <input
            value={cfg.baseUrl}
            onChange={(e) => patch("baseUrl", e.target.value)}
            placeholder="https://api.deepseek.com/v1"
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">API Key（只存本机）</span>
          <input
            type="password"
            value={cfg.apiKey}
            onChange={(e) => patch("apiKey", e.target.value)}
            placeholder="sk-..."
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">模型名</span>
          <input
            value={cfg.model}
            onChange={(e) => patch("model", e.target.value)}
            placeholder="deepseek-chat"
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">温度（0~2，越小越稳定）</span>
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={cfg.temperature}
            onChange={(e) => patch("temperature", Number(e.target.value))}
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>

        <p className="rounded-md bg-[var(--accent-soft)] px-2 py-1.5 text-xs text-[var(--dim)]">
          配置直连你填写的服务商，Key 只存本机数据库。导出文件含明文 Key，请勿外传。
        </p>
        {msg && <p className="text-xs text-[var(--accent)]">{msg}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button onClick={() => void save()} className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-white">
            保存
          </button>
          <button onClick={doExport} className="rounded-md border border-[var(--line)] px-3 py-1.5">
            导出配置
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="rounded-md border border-[var(--line)] px-3 py-1.5"
          >
            导入配置
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void doImport(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
