import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Minimal OpenAI-compatible chat client.
 *
 * Provider is detected from the key prefix:
 *   gsk_...  -> Groq   (https://api.groq.com/openai/v1)
 *   xai-...  -> xAI    (https://api.x.ai/v1)
 * LLM_BASE_URL / LLM_MODEL override detection. When LLM_MODEL is not set, the
 * model is picked from the provider's /models list using a preference order,
 * so retired model names do not break the demo.
 */

type Provider = 'groq' | 'xai' | 'custom';

const PREFERRED_MODELS: Record<Provider, string[]> = {
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'qwen/qwen3-32b',
    'openai/gpt-oss-20b',
    'llama-3.1-8b-instant',
  ],
  xai: ['grok-4-fast-non-reasoning', 'grok-4-1-fast-non-reasoning', 'grok-3-mini', 'grok-4-fast', 'grok-3', 'grok-4'],
  custom: [],
};

const NON_CHAT = /whisper|tts|guard|embed|image|vision-only|playai|distil|prompt-guard|moderation/i;

function detectProvider(): { provider: Provider; baseUrl: string } {
  const key = env.llm.apiKey;
  if (env.llm.baseUrl) {
    const p: Provider = env.llm.baseUrl.includes('groq') ? 'groq' : env.llm.baseUrl.includes('x.ai') ? 'xai' : 'custom';
    return { provider: p, baseUrl: env.llm.baseUrl.replace(/\/$/, '') };
  }
  if (key.startsWith('xai-')) return { provider: 'xai', baseUrl: 'https://api.x.ai/v1' };
  return { provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1' };
}

let resolvedModel: string | null = null;
let modelPromise: Promise<string | null> | null = null;
let lastError: string | null = null;

export function llmEnabled(): boolean {
  return env.llm.apiKey.length > 0;
}

async function resolveModel(): Promise<string | null> {
  if (env.llm.model) return env.llm.model;
  if (resolvedModel) return resolvedModel;
  if (!modelPromise) {
    modelPromise = (async () => {
      const { provider, baseUrl } = detectProvider();
      try {
        const res = await fetch(`${baseUrl}/models`, {
          headers: { Authorization: `Bearer ${env.llm.apiKey}` },
          signal: AbortSignal.timeout(env.llm.timeoutMs),
        });
        if (!res.ok) throw new Error(`models list HTTP ${res.status}`);
        const body = (await res.json()) as { data?: Array<{ id: string; active?: boolean }> };
        const ids = (body.data ?? []).filter((m) => m.active !== false).map((m) => m.id);
        const pick =
          PREFERRED_MODELS[provider].find((m) => ids.includes(m)) ?? ids.find((id) => !NON_CHAT.test(id)) ?? null;
        resolvedModel = pick;
        logger.info({ provider, model: pick }, 'LLM model selected');
        return pick;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger.warn({ err: lastError, provider }, 'Could not list LLM models; using provider default');
        resolvedModel = PREFERRED_MODELS[provider][0] ?? null;
        return resolvedModel;
      } finally {
        modelPromise = null;
      }
    })();
  }
  return modelPromise;
}

export interface ChatOptions {
  system: string;
  user: string;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

/** Returns the assistant text, or null when the LLM is disabled or failed. */
export async function chat(opts: ChatOptions): Promise<string | null> {
  if (!llmEnabled()) return null;
  const model = await resolveModel();
  if (!model) return null;
  const { baseUrl } = detectProvider();

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
    temperature: opts.temperature ?? 0.1,
    max_tokens: opts.maxTokens ?? 600,
  };
  if (opts.json) body.response_format = { type: 'json_object' };

  const send = async (payload: Record<string, unknown>) =>
    fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.llm.apiKey}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(env.llm.timeoutMs),
    });

  try {
    let res = await send(body);
    if (res.status === 400 && opts.json) {
      // Some models reject response_format; retry with instructions only.
      const { response_format: _drop, ...rest } = body;
      res = await send(rest);
    }
    if (!res.ok) {
      const text = await res.text();
      lastError = `HTTP ${res.status}: ${text.slice(0, 300)}`;
      logger.warn({ status: res.status, body: text.slice(0, 300) }, 'LLM request failed');
      if (res.status === 404 && !env.llm.model) resolvedModel = null; // model retired; re-resolve next time
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? null;
    lastError = null;
    return content ? stripThinking(content) : null;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    logger.warn({ err: lastError }, 'LLM request error');
    return null;
  }
}

/** Remove <think>...</think> blocks some reasoning models emit. */
function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/** Parse a JSON object out of a model response (tolerates code fences). */
export function parseJsonObject<T>(text: string | null): T | null {
  if (!text) return null;
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export async function llmStatus(): Promise<{
  enabled: boolean;
  provider: string | null;
  model: string | null;
  lastError: string | null;
}> {
  if (!llmEnabled()) return { enabled: false, provider: null, model: null, lastError: null };
  const { provider } = detectProvider();
  const model = await resolveModel();
  return { enabled: true, provider, model, lastError };
}
