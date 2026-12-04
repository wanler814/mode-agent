export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface LlmPublicStatus {
  mode: "live_llm" | "local_fallback";
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  maskedKey: string | null;
  source: "web_ui" | "env" | "none";
}

const DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const DEFAULT_MODEL = "deepseek-chat";

// undefined = inherit process.env; null = explicitly switched to offline mode via Web UI
let runtimeOverride: LlmConfig | null | undefined = undefined;

function getEnvConfig(): LlmConfig | null {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (process.env.LLM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    model: process.env.LLM_MODEL?.trim() || DEFAULT_MODEL,
  };
}

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

export function getLlmConfig(): LlmConfig | null {
  if (runtimeOverride !== undefined) {
    return runtimeOverride;
  }
  return getEnvConfig();
}

export function detectLlmMode(): "live_llm" | "local_fallback" {
  return getLlmConfig() ? "live_llm" : "local_fallback";
}

export function getLlmPublicStatus(): LlmPublicStatus {
  const active = getLlmConfig();
  if (!active) {
    return {
      mode: "local_fallback",
      baseUrl: (process.env.LLM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
      model: process.env.LLM_MODEL?.trim() || DEFAULT_MODEL,
      hasApiKey: false,
      maskedKey: null,
      source: "none",
    };
  }
  return {
    mode: "live_llm",
    baseUrl: active.baseUrl,
    model: active.model,
    hasApiKey: true,
    maskedKey: maskApiKey(active.apiKey),
    source: runtimeOverride !== undefined ? "web_ui" : "env",
  };
}

export function setRuntimeLlmConfig(input: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  clear?: boolean;
}): LlmPublicStatus {
  if (input.clear) {
    runtimeOverride = null;
    return getLlmPublicStatus();
  }

  const current = getLlmConfig();
  const nextKey =
    input.apiKey !== undefined ? input.apiKey.trim() : (current?.apiKey ?? "");

  if (!nextKey) {
    runtimeOverride = null;
    return getLlmPublicStatus();
  }

  const rawBase = (
    input.baseUrl?.trim() ||
    current?.baseUrl ||
    process.env.LLM_BASE_URL?.trim() ||
    DEFAULT_BASE_URL
  ).replace(/\/+$/, "");

  if (!/^https?:\/\/.+/i.test(rawBase)) {
    throw new Error("Base URL 必须以 http:// 或 https:// 开头");
  }

  const nextModel =
    input.model?.trim() ||
    current?.model ||
    process.env.LLM_MODEL?.trim() ||
    DEFAULT_MODEL;

  runtimeOverride = {
    apiKey: nextKey,
    baseUrl: rawBase,
    model: nextModel,
  };
  return getLlmPublicStatus();
}

export async function testLlmConnection(draft?: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}): Promise<{
  ok: boolean;
  latencyMs: number;
  modelReply?: string;
  error?: string;
}> {
  const current = getLlmConfig();
  const apiKey = draft?.apiKey?.trim() || current?.apiKey || "";
  const baseUrl = (
    draft?.baseUrl?.trim() ||
    current?.baseUrl ||
    process.env.LLM_BASE_URL?.trim() ||
    DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
  const model =
    draft?.model?.trim() ||
    current?.model ||
    process.env.LLM_MODEL?.trim() ||
    DEFAULT_MODEL;

  if (!apiKey) {
    return { ok: false, latencyMs: 0, error: "请先填写 API Key 再测试连通性。" };
  }
  if (!/^https?:\/\/.+/i.test(baseUrl)) {
    return { ok: false, latencyMs: 0, error: "Base URL 格式无效，必须以 http:// 或 https:// 开头。" };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 512,
        messages: [
          { role: "system", content: "Reply with OK only." },
          { role: "user", content: "Ping" },
        ],
      }),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        latencyMs,
        error: `HTTP ${res.status}${errText ? ` · ${errText.slice(0, 160)}` : ""}`,
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const modelReply = data.choices?.[0]?.message?.content?.trim() || "OK";
    return { ok: true, latencyMs, modelReply };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "请求超时（>15s），请检查网络或代理设置及 Base URL"
        : err instanceof Error
          ? err.message
          : "连接失败";
    return { ok: false, latencyMs, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function callOpenAiCompatible(
  systemPrompt: string,
  userPrompt: string,
  jsonMode = false
): Promise<string | null> {
  const cfg = getLlmConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const body: Record<string, unknown> = {
      model: cfg.model,
      temperature: 0.1,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
    if (jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
