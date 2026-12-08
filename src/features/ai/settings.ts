import { settingsApi } from "../settings/api";
import { DEFAULT_AI_CONFIG, type AiConfig } from "./types";

const KEY = "ai.config";

/** 从 settings 表读配置；任何异常都回退到空配置，绝不因为 AI 影响主流程 */
export async function loadAiConfig(): Promise<AiConfig> {
  try {
    const raw = await settingsApi.get(KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const v = JSON.parse(raw) as Partial<AiConfig>;
    return {
      baseUrl: typeof v.baseUrl === "string" ? v.baseUrl : "",
      apiKey: typeof v.apiKey === "string" ? v.apiKey : "",
      model: typeof v.model === "string" ? v.model : "",
      temperature:
        typeof v.temperature === "number" && v.temperature >= 0 && v.temperature <= 2
          ? v.temperature
          : 0.3,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export async function saveAiConfig(cfg: AiConfig): Promise<void> {
  await settingsApi.set(KEY, JSON.stringify(cfg));
}

/** 导出为 JSON 文本（只含配置，不含 Key 之外的敏感数据） */
export function exportAiConfig(cfg: AiConfig): string {
  return JSON.stringify({ format: "clip-ai-config", version: 1, config: cfg }, null, 2);
}

/** 解析导入的配置，容错裸对象与带 config 包装两种格式 */
export function parseAiConfig(text: string): AiConfig {
  const parsed = JSON.parse(text) as unknown;
  const root = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  const src = (root?.config && typeof root.config === "object"
    ? root.config
    : root) as Partial<AiConfig> | null;
  if (!src) throw new Error("不是合法的 AI 配置文件");
  return {
    baseUrl: typeof src.baseUrl === "string" ? src.baseUrl : "",
    apiKey: typeof src.apiKey === "string" ? src.apiKey : "",
    model: typeof src.model === "string" ? src.model : "",
    temperature:
      typeof src.temperature === "number" && src.temperature >= 0 && src.temperature <= 2
        ? src.temperature
        : 0.3,
  };
}

export function aiConfigured(cfg: AiConfig): boolean {
  return Boolean(cfg.baseUrl.trim() && cfg.apiKey.trim() && cfg.model.trim());
}
