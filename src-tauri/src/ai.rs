//! 精简 AI 引擎：只做 OpenAI 兼容的 /chat/completions（非流式）。
//!
//! - 放在 Rust 侧：WebView 直连第三方 API 会被 CORS 拦，且无法自定义超时。
//! - 配置（base_url / api_key / model）由前端存进 settings 表，这里只接收调用参数。
//! - 不内置任何厂商预设、不做流式、不做生图——保持模块独立，随时可拆。

use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Deserialize)]
pub struct AiMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct AiChatRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<AiMessage>,
    #[serde(default = "default_temperature")]
    pub temperature: f32,
}

fn default_temperature() -> f32 {
    0.3
}

#[derive(Debug, Serialize)]
pub struct AiChatResult {
    pub content: String,
    pub model: String,
    pub tokens: Option<u64>,
}

fn truncate(s: &str, max: usize) -> String {
    let mut out: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

fn endpoint(base: &str, suffix: &str) -> String {
    format!("{}/{}", base.trim().trim_end_matches('/'), suffix)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))
}

/// 调用 OpenAI 兼容的 chat/completions，返回第一条回复文本。
#[tauri::command]
pub async fn ai_chat(req: AiChatRequest) -> Result<AiChatResult, String> {
    if req.base_url.trim().is_empty() {
        return Err("未配置 API 地址（Base URL）".into());
    }
    if req.api_key.trim().is_empty() {
        return Err("未配置 API Key，请到设置里填写".into());
    }
    if req.model.trim().is_empty() {
        return Err("未配置模型名称".into());
    }
    if req.messages.is_empty() {
        return Err("消息为空".into());
    }

    let body = serde_json::json!({
        "model": req.model,
        "messages": req.messages.iter().map(|m| {
            serde_json::json!({ "role": m.role, "content": m.content })
        }).collect::<Vec<_>>(),
        "temperature": req.temperature,
        "stream": false,
    });

    let resp = client()?
        .post(endpoint(&req.base_url, "chat/completions"))
        .bearer_auth(req.api_key.trim())
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败：{e}"))?;

    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取响应失败：{e}"))?;

    if !status.is_success() {
        return Err(format!(
            "HTTP {}：{}",
            status.as_u16(),
            truncate(&text, 400)
        ));
    }

    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| format!("响应不是合法 JSON：{}", truncate(&text, 300)))?;

    // 兼容少数网关把 content 放在数组里的情况
    let content = value["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| {
            value["choices"][0]["message"]["content"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|b| b["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("")
                })
        })
        .unwrap_or_default();

    if content.trim().is_empty() {
        return Err(format!("模型返回为空：{}", truncate(&text, 300)));
    }

    Ok(AiChatResult {
        content,
        model: req.model,
        tokens: value["usage"]["total_tokens"].as_u64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_trims_trailing_slash() {
        assert_eq!(
            endpoint("https://api.deepseek.com/v1/", "chat/completions"),
            "https://api.deepseek.com/v1/chat/completions"
        );
    }

    #[test]
    fn truncate_keeps_chinese_chars() {
        let s = "你好世界".repeat(100);
        let out = truncate(&s, 5);
        assert_eq!(out.chars().count(), 6); // 5 字符 + 省略号
        assert!(out.ends_with('…'));
    }

    #[test]
    fn default_temperature_is_conservative() {
        assert_eq!(default_temperature(), 0.3);
    }
}
