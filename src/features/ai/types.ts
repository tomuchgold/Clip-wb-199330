/** AI 能力：多服务商配置（全部走 OpenAI 兼容协议）+ 选区动作。结构参考 noteapp。 */

export type ProviderId =
  | "sensenova"
  | "agnes"
  | "deepseek"
  | "zhipu"
  | "moonshot"
  | "qwen"
  | "openai"
  | "openrouter"
  | "ollama"
  | "custom";

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  baseUrl: string;
  /** 预设模型，第一个为默认 */
  models: string[];
  /** 本地 Ollama 不需要 Key */
  needKey: boolean;
  note?: string;
}

/** 预设服务商：全部走 OpenAI 兼容的 /chat/completions。用户常用的日日新、Agnes 排在最前。 */
export const PROVIDERS: ProviderPreset[] = [
  {
    id: "sensenova",
    name: "商汤日日新 SenseNova",
    baseUrl: "https://token.sensenova.cn/v1",
    models: ["sensenova-6.8-flash-lite", "SenseChat-5", "SenseChat-Turbo"],
    needKey: true,
    note: "官方 OpenAI 兼容端点；旧控制台可改用 https://api.sensenova.cn/compatible-mode/v1",
  },
  {
    id: "agnes",
    name: "Agnes AI",
    baseUrl: "https://apihub.agnes-ai.com/v1",
    models: ["agnes-2.5-flash", "agnes-2.5-pro", "agnes-2.5-pro-beta"],
    needKey: true,
    note: "OpenAI 兼容网关，flash 便宜、pro 推理强",
  },
  {
    id: "deepseek",
    name: "DeepSeek 深度求索",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    needKey: true,
    note: "性价比高，中文表现好",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4-plus", "glm-4-flash", "glm-4-air"],
    needKey: true,
  },
  {
    id: "moonshot",
    name: "月之暗面 Kimi",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
    needKey: true,
  },
  {
    id: "qwen",
    name: "阿里通义千问",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-plus", "qwen-turbo", "qwen-max"],
    needKey: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
    needKey: true,
    note: "国内网络通常需要代理",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "deepseek/deepseek-chat"],
    needKey: true,
  },
  {
    id: "ollama",
    name: "Ollama 本地",
    baseUrl: "http://localhost:11434/v1",
    models: ["qwen2.5:7b", "llama3.2", "deepseek-r1:7b"],
    needKey: false,
    note: "本地跑模型，无需 Key，需先启动 Ollama",
  },
  {
    id: "custom",
    name: "自定义（OpenAI 兼容）",
    baseUrl: "",
    models: [],
    needKey: true,
    note: "填写任意 OpenAI 兼容网关，如 one-api / new-api 自建中转",
  },
];

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
}

export interface AiConfig {
  /** 当前使用的服务商 */
  active: ProviderId;
  /** 各家独立保存的配置，切换不丢 */
  providers: Partial<Record<ProviderId, ProviderConfig>>;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  active: "sensenova",
  providers: {},
};

export function providerPreset(id: ProviderId): ProviderPreset {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
}

export function defaultProviderConfig(id: ProviderId): ProviderConfig {
  const p = providerPreset(id);
  return { baseUrl: p.baseUrl, apiKey: "", model: p.models[0] ?? "", temperature: 0.3 };
}

/** 取当前（或指定）服务商的有效配置：预设打底 + 已保存覆盖 */
export function resolveConfig(c: AiConfig, id: ProviderId = c.active): ProviderConfig {
  return { ...defaultProviderConfig(id), ...(c.providers[id] ?? {}) };
}

/** 是否已可调用 */
export function isConfigured(c: AiConfig, id: ProviderId = c.active): boolean {
  const preset = providerPreset(id);
  const cfg = resolveConfig(c, id);
  const keyOk = !preset.needKey || cfg.apiKey.trim().length > 0;
  return keyOk && cfg.baseUrl.trim().length > 0 && cfg.model.trim().length > 0;
}

/** 选区动作：system 提示词 */
export const AI_ACTIONS = [
  { key: "polish", label: "润色文字", prompt: "请润色以下文本，保持原意，让表达更通顺自然。只输出润色后的文本，不要解释。" },
  { key: "condense", label: "提炼要点", prompt: "请提炼以下文本的核心要点，用简洁的要点列表呈现。只输出结果。" },
  { key: "translate-en", label: "译为中文", prompt: "请把以下文本翻译成中文。只输出译文。" },
  { key: "translate-zh", label: "译为英文", prompt: "请把以下文本翻译成英文。只输出译文。" },
  { key: "explain", label: "解释说明", prompt: "请解释以下文本的含义与背景。只输出解释内容。" },
  { key: "custom", label: "自定义指令", prompt: "" },
] as const;

export type AiActionKey = (typeof AI_ACTIONS)[number]["key"];
