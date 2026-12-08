import { cmd } from "../../shared/lib/ipc";
import { aiConfigured } from "./settings";
import { AI_ACTIONS, resolveConfig, type AiActionKey, type AiConfig } from "./types";

type ChatMessage = { role: string; content: string };

export const aiApi = {
  /** 对选区文本执行某个预设动作（用当前选中的服务商） */
  async run(action: AiActionKey, selection: string, cfg: AiConfig, customPrompt?: string) {
    if (!aiConfigured(cfg)) {
      throw new Error("AI 未配置：请到顶栏 ✦ AI 里选择服务商并填写 Key 和模型");
    }
    const preset = AI_ACTIONS.find((a) => a.key === action);
    const system =
      action === "custom"
        ? customPrompt || "请按用户指令处理以下文本。"
        : preset?.prompt || "处理以下文本。";
    const messages: ChatMessage[] = [
      { role: "system", content: system },
      { role: "user", content: selection },
    ];
    const active = resolveConfig(cfg);
    return cmd<{ content: string; model: string; tokens: number | null }>("ai_chat", {
      req: {
        base_url: active.baseUrl,
        api_key: active.apiKey,
        model: active.model,
        messages,
        temperature: active.temperature,
      },
    });
  },
};
