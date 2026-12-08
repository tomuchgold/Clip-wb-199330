import { settingsApi } from "../settings/api";
import {
  DEFAULT_AI_CONFIG,
  PROVIDERS,
  type AiConfig,
  type ProviderConfig,
  type ProviderId,
} from "./types";

const KEY = "ai.config";

function validProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDERS.some((p) => p.id === value);
}

function sanitizeProviderConfig(value: unknown): ProviderConfig | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ProviderConfig>;
  return {
    baseUrl: typeof v.baseUrl === "string" ? v.baseUrl : "",
    apiKey: typeof v.apiKey === "string" ? v.apiKey : "",
    model: typeof v.model === "string" ? v.model : "",
    temperature:
      typeof v.temperature === "number" && v.temperature >= 0 && v.temperature <= 2
        ? v.temperature
        : 0.3,
  };
}

/**
 * 从 settings 表读配置。兼容三种来源：
 * 1. 新多服务商结构（active + providers）
 * 2. 旧单配置结构（baseUrl/apiKey/model/temperature）→ 迁移到 custom
 * 3. 无法识别 → 默认配置
 * 任何异常都回退到空配置，绝不让 AI 影响主流程。
 */
export function normalizeAiConfig(raw: unknown): AiConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_AI_CONFIG, providers: {} };
  const obj = raw as Record<string, unknown>;

  // 新结构：有 providers
  if (obj.providers && typeof obj.providers === "object") {
    const providers: AiConfig["providers"] = {};
    for (const [k, v] of Object.entries(obj.providers as Record<string, unknown>)) {
      if (!validProviderId(k)) continue;
      const cfg = sanitizeProviderConfig(v);
      if (cfg) providers[k] = cfg;
    }
    const active = validProviderId(obj.active) ? obj.active : DEFAULT_AI_CONFIG.active;
    return { active, providers };
  }

  // 旧结构：单配置 → 迁移到 custom 并设为当前
  if ("baseUrl" in obj || "apiKey" in obj || "model" in obj) {
    const legacy = sanitizeProviderConfig(obj);
    if (legacy) {
      return { active: "custom", providers: { custom: legacy } };
    }
  }

  return { ...DEFAULT_AI_CONFIG, providers: {} };
}

export async function loadAiConfig(): Promise<AiConfig> {
  try {
    const raw = await settingsApi.get(KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG, providers: {} };
    return normalizeAiConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_AI_CONFIG, providers: {} };
  }
}

export async function saveAiConfig(cfg: AiConfig): Promise<void> {
  await settingsApi.set(KEY, JSON.stringify(cfg));
}

/** 导出为 JSON 文本（含明文 Key，界面已提示） */
export function exportAiConfig(cfg: AiConfig): string {
  return JSON.stringify(
    {
      app: "clip19933027884",
      kind: "ai-config",
      version: 2,
      exportedAt: new Date().toISOString(),
      active: cfg.active,
      providers: cfg.providers,
    },
    null,
    2,
  );
}

/** 解析导入配置：兼容 v2 多服务商、v1 包装、裸旧配置 */
export function parseAiConfig(text: string): AiConfig {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object") throw new Error("不是合法的 AI 配置文件");
  const root = parsed as Record<string, unknown>;

  // v2 结构直接走归一化
  if (root.providers && validProviderId(root.active)) {
    return normalizeAiConfig(root);
  }
  // v1 的 { format, version, config } 包装
  if (root.config && typeof root.config === "object") {
    return normalizeAiConfig(root.config);
  }
  return normalizeAiConfig(root);
}

/** 当前服务商是否可调用。保留此名以兼容旧调用点。 */
export function aiConfigured(cfg: AiConfig): boolean {
  // 导入 isConfigured 会造成循环依赖风险，这里用最小实现
  const preset = PROVIDERS.find((p) => p.id === cfg.active) ?? PROVIDERS[PROVIDERS.length - 1];
  const p = cfg.providers[cfg.active];
  const baseUrl = p?.baseUrl ?? preset.baseUrl;
  const apiKey = p?.apiKey ?? "";
  const model = p?.model ?? preset.models[0] ?? "";
  const keyOk = !preset.needKey || apiKey.trim().length > 0;
  return keyOk && baseUrl.trim().length > 0 && model.trim().length > 0;
}
