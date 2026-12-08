import { useEffect, useRef, useState } from "react";
import Modal from "../../shared/ui/Modal";
import { exportAiConfig, loadAiConfig, parseAiConfig, saveAiConfig } from "./settings";
import {
  defaultProviderConfig,
  providerPreset,
  resolveConfig,
  type AiConfig,
  type ProviderConfig,
  type ProviderId,
  PROVIDERS,
} from "./types";

/** 当前服务商是否配好了 */
function ready(cfg: AiConfig): boolean {
  const preset = providerPreset(cfg.active);
  const c = resolveConfig(cfg);
  const keyOk = !preset.needKey || c.apiKey.trim().length > 0;
  return keyOk && c.baseUrl.trim().length > 0 && c.model.trim().length > 0;
}

export default function AiSettingsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [cfg, setCfg] = useState<AiConfig>({ active: "sensenova", providers: {} });
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadAiConfig().then(setCfg);
    setMsg("");
  }, [open]);

  const preset = providerPreset(cfg.active);
  const current = resolveConfig(cfg);

  /** 改当前服务商的某项配置 */
  const patch = (key: keyof ProviderConfig, value: string | number) =>
    setCfg((c) => ({
      ...c,
      providers: {
        ...c.providers,
        [c.active]: { ...resolveConfig(c), [key]: value },
      },
    }));

  /** 切换服务商：首次切到某家时用预设打底，之前填过的保留 */
  const switchProvider = (id: ProviderId) =>
    setCfg((c) => ({
      ...c,
      active: id,
      providers: { ...c.providers, [id]: c.providers[id] ?? defaultProviderConfig(id) },
    }));

  const save = async () => {
    setSaving(true);
    try {
      await saveAiConfig(cfg);
      setMsg(`已保存，当前服务商：${preset.name}`);
    } catch (e) {
      setMsg(`保存失败：${String(e)}`);
    } finally {
      setSaving(false);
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

  return (
    <Modal open={open} title="AI 设置（多服务商 · OpenAI 兼容）" onClose={onClose}>
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">服务商（每家独立保存，切换不丢）</span>
          <select
            value={cfg.active}
            onChange={(e) => switchProvider(e.target.value as ProviderId)}
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          >
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        {preset.note && (
          <p className="rounded-md bg-[var(--accent-soft)] px-2 py-1.5 text-xs text-[var(--dim)]">
            {preset.note}
          </p>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">API 地址（Base URL）</span>
          <input
            value={current.baseUrl}
            onChange={(e) => patch("baseUrl", e.target.value)}
            placeholder={preset.baseUrl || "https://api.example.com/v1"}
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">
            API Key（只存本机）{!preset.needKey && " · 本地模型可不填"}
          </span>
          <input
            type="password"
            value={current.apiKey}
            onChange={(e) => patch("apiKey", e.target.value)}
            placeholder={preset.needKey ? "sk-..." : "可选"}
            autoComplete="off"
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">模型名</span>
          <input
            value={current.model}
            onChange={(e) => patch("model", e.target.value)}
            list="ai-model-options"
            placeholder={preset.models[0] || "填写模型名称"}
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
          <datalist id="ai-model-options">
            {preset.models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          {preset.models.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-1">
              {preset.models.map((m) => (
                <button
                  key={m}
                  onClick={() => patch("model", m)}
                  className={`rounded border px-1.5 py-0.5 text-xs transition ${
                    current.model === m
                      ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                      : "border-[var(--line)] hover:border-[var(--accent)]"
                  }`}
                >
                  {m}
                </button>
              ))}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[var(--dim)]">温度（0~2，越小越稳定）</span>
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={current.temperature}
            onChange={(e) => patch("temperature", Number(e.target.value))}
            className="rounded-md border border-[var(--line)] bg-[var(--input)] px-2 py-1.5 outline-none focus:border-[var(--accent)]"
          />
        </label>

        <p className="rounded-md bg-[var(--accent-soft)] px-2 py-1.5 text-xs text-[var(--dim)]">
          配置直连所选服务商，Key 只存本机数据库。导出文件含明文 Key，请勿外传。
        </p>
        {msg && <p className="text-xs text-[var(--accent)]">{msg}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            onClick={() => void save()}
            disabled={saving}
            className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-white disabled:opacity-60"
          >
            {saving ? "保存中…" : "保存"}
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
          <span className={`ml-auto text-xs ${ready(cfg) ? "text-green-600" : "text-[var(--dim)]"}`}>
            {ready(cfg) ? `● 可用：${preset.name} / ${current.model}` : "○ 尚未配置完成"}
          </span>
        </div>
      </div>
    </Modal>
  );
}
