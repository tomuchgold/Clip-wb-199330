import { cmd } from "../../shared/lib/ipc";
import type { AiActionKey, AiConfig } from "./types";
import { AI_ACTIONS } from "./types";
import { aiConfigured } from "./settings";

type ChatMessage = { role: string; content: string };

export const aiApi = {
  /** 对选区文本执行某个预设动作 */
  async run(action: AiActionKey, selection: string, cfg: AiConfig, customPrompt?: string) {
    if (!aiConfigured(cfg)) {
      throw new Error("AI 未配置：请到设置里填写 Base URL、API Key 和模型");
    }
    const preset = AI_ACTIONS.find((a) => a.key === action);
    const system = action === "custom" ? (customPrompt || "请按用户指令处理以下文本。") : preset?.prompt || "处理以下文本。";
    const messages: ChatMessage[] = [
      { role: "system", content: system },
      { role: "user", content: selection },
    ];
    return cmd<{ content: string; model: string; tokens: number | null }>("ai_chat", {
      req: {
        base_url: cfg.baseUrl,
        api_key: cfg.apiKey,
        model: cfg.model,
        messages,
        temperature: cfg.temperature,
      },
    });
  },
};
