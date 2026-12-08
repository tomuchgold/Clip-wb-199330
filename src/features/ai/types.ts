export type AiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: "",
  apiKey: "",
  model: "",
  temperature: 0.3,
};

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
