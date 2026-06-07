import dayjs from 'dayjs';
import { LlmProviderStatus } from '../../src/types';

type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmChatMessage {
  role: LlmRole;
  content: string;
}

export interface LlmJsonResult<T> {
  ok: boolean;
  data?: T;
  provider: LlmProviderStatus;
  rawText?: string;
  errorMessage?: string;
  durationMs: number;
}

function env(name: string) {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function maskSecret(value?: string) {
  if (!value) return undefined;
  if (value.length <= 8) return '****';
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function maskEndpoint(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.replace(/([?&](api_key|key|token|secret)=)[^&]+/gi, '$1****');
  }
}

function normalizeChatCompletionEndpoint(value: string) {
  const base = value.trim().replace(/\/$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/compatible-mode\/v1$/i.test(base) || /\/v1$/i.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function resolveConfig() {
  const enabled =
    env('REAL_LLM_PROVIDER_ENABLED') === 'true' ||
    env('AI_PROVIDER') === 'bailian' ||
    env('LLM_PROVIDER') === 'bailian';
  const apiKey = env('BAILIAN_API_KEY') || env('ALIYUN_BAILIAN_API_KEY') || env('DASHSCOPE_API_KEY');
  const rawBaseUrl =
    env('BAILIAN_OPENAI_COMPATIBLE_URL') ||
    env('BAILIAN_OPENAI_BASE_URL') ||
    env('ALIYUN_BAILIAN_OPENAI_COMPATIBLE_URL') ||
    env('DASHSCOPE_BASE_URL') ||
    'https://dashscope.aliyuncs.com/compatible-mode/v1';
  const model = env('BAILIAN_MODEL') || env('ALIYUN_BAILIAN_MODEL') || env('DASHSCOPE_MODEL') || env('AI_MODEL') || 'qwen-plus';
  const timeoutMs = Number(env('BAILIAN_TIMEOUT_MS') || env('LLM_TIMEOUT_MS') || 12000);
  return {
    enabled,
    apiKey,
    endpoint: normalizeChatCompletionEndpoint(rawBaseUrl),
    model,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 12000
  };
}

export function getLlmProviderStatus(): LlmProviderStatus {
  const config = resolveConfig();
  const missingRequirements: string[] = [];
  if (!config.enabled) missingRequirements.push('REAL_LLM_PROVIDER_ENABLED');
  if (!config.apiKey) missingRequirements.push('BAILIAN_API_KEY');
  if (!config.model) missingRequirements.push('BAILIAN_MODEL');
  const configured = Boolean(config.apiKey && config.model);
  const runtimeReady = config.enabled && configured;
  return {
    provider: runtimeReady ? '阿里云百炼' : '规则引擎',
    enabled: config.enabled,
    configured,
    runtimeReady,
    mode: runtimeReady ? 'real' : 'fallback',
    status: runtimeReady ? 'ready' : config.enabled ? 'not_configured' : 'fallback',
    model: config.model,
    endpointMasked: maskEndpoint(config.endpoint),
    apiKeyMasked: maskSecret(config.apiKey),
    message: runtimeReady
      ? `阿里云百炼大模型已启用，模型 ${config.model}`
      : config.enabled
        ? `阿里云百炼未配置完整：${missingRequirements.join('、')}`
        : '当前使用规则引擎生成AI建议，未启用真实大模型',
    missingRequirements,
    lastCheckedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
}

function extractContent(payload: unknown) {
  const data = payload as {
    choices?: Array<{ message?: { content?: string }; text?: string }>;
    output?: { text?: string };
  };
  return data.choices?.[0]?.message?.content || data.choices?.[0]?.text || data.output?.text || '';
}

function parseJsonObject<T>(text: string): T | undefined {
  const trimmed = text.trim();
  const candidates = [
    trimmed,
    trimmed.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()
  ];
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

export async function completeLlmJson<T>(
  purpose: 'sales_suggestion' | 'assistant_answer' | 'connection_test',
  messages: LlmChatMessage[],
  options: { temperature?: number; maxTokens?: number } = {}
): Promise<LlmJsonResult<T>> {
  const startedAt = Date.now();
  const provider = getLlmProviderStatus();
  if (!provider.runtimeReady) {
    return {
      ok: false,
      provider,
      durationMs: 0,
      errorMessage: provider.message
    };
  }

  const config = resolveConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(config.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 900
      })
    });
    const text = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        provider,
        rawText: text.slice(0, 500),
        durationMs: Date.now() - startedAt,
        errorMessage: `${purpose} 调用失败：HTTP ${response.status}`
      };
    }
    const payload = JSON.parse(text) as unknown;
    const content = extractContent(payload);
    const data = parseJsonObject<T>(content);
    if (!data) {
      return {
        ok: false,
        provider,
        rawText: content.slice(0, 500),
        durationMs: Date.now() - startedAt,
        errorMessage: `${purpose} 未返回可解析JSON`
      };
    }
    return {
      ok: true,
      data,
      provider,
      rawText: content,
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      ok: false,
      provider,
      durationMs: Date.now() - startedAt,
      errorMessage: (error as { name?: string }).name === 'AbortError'
        ? `${purpose} 调用超时`
        : error instanceof Error ? error.message : `${purpose} 调用异常`
    };
  } finally {
    clearTimeout(timer);
  }
}
