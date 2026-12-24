import { getEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';

/**
 * Reusable server-only AI provider abstraction.
 *
 * Designed to serve:
 *   - Milestone 5: Chat moderation (structured JSON output)
 *   - Milestone 6: Ball commentary, grounded cricket Q&A, innings summaries
 *
 * Never exposes API keys in logs, URLs, or frontend responses.
 * Uses native Node `fetch` + `AbortController` timeout + bounded concurrency.
 */

const DEFAULT_MODELS = Object.freeze({
  gemini: 'gemini-3.5-flash-lite',
  groq: 'llama-3.1-8b-instant',
  openrouter: 'google/gemini-2.5-flash-lite',
});

let testProviderOverride = null;

// Separate concurrency pools so background commentary NEVER starves
// interactive chat moderation or user-initiated Ask the Match Q&A.
const pools = {
  interactive: { active: 0, queue: [] },
  commentary: { active: 0, queue: [] },
};

/**
 * Allows isolated automated tests (`NODE_ENV === 'test'`) to inject a
 * deterministic mock provider without ever risking production bypass.
 */
export function setAIProviderOverride(handler) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('AI provider override is strictly restricted to NODE_ENV=test.');
  }
  testProviderOverride = handler;
}

export function resetAIProviderOverride() {
  testProviderOverride = null;
}

async function withConcurrencySlot(channel, maxConcurrency, fn) {
  const pool = pools[channel] || pools.interactive;
  if (pool.active >= maxConcurrency) {
    if (pool.queue.length >= maxConcurrency * 4) {
      throw new AppError(
        'AI service is temporarily busy. Please try again.',
        503,
        'AI_UNAVAILABLE'
      );
    }
    await new Promise((resolve) => pool.queue.push(resolve));
  }

  pool.active += 1;
  try {
    return await fn();
  } finally {
    pool.active -= 1;
    const next = pool.queue.shift();
    if (next) next();
  }
}

export function getActiveAIConfig() {
  const env = getEnv();
  const provider = env.AI_PROVIDER || 'gemini';
  const model = env.AI_MODEL?.trim() || DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;
  return {
    provider,
    model,
    apiKey: env.AI_API_KEY?.trim() || '',
    timeoutMs: env.AI_TIMEOUT_MS || 8000,
    maxConcurrency: env.AI_MAX_CONCURRENCY || 10,
    commentaryMaxConcurrency: Math.max(1, Math.min(2, Math.floor((env.AI_MAX_CONCURRENCY || 10) / 4) || 1)),
  };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new AppError(
        'AI moderation timed out. Please try again.',
        503,
        'MODERATION_TIMEOUT'
      );
    }
    throw new AppError(
      'Unable to reach AI moderation service. Please try again.',
      503,
      'MODERATION_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  responseSchema,
  timeoutMs,
  temperature = 0,
  maxOutputTokens = 200,
}) {
  // Pass API key via header (NOT query string) so it never leaks in HTTP logs
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature,
      maxOutputTokens,
      responseMimeType: 'application/json',
      ...(responseSchema ? { responseSchema } : {}),
    },
  };

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    },
    timeoutMs
  );

  if (!res.ok) {
    const err = new AppError(
      'AI provider returned an error. Please try again.',
      503,
      res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_UNAVAILABLE'
    );
    err.providerStatus = res.status;
    const ra = Number(res.headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) err.retryAfterSeconds = ra;
    throw err;
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw new AppError(
      'AI provider returned an empty response.',
      503,
      'AI_INVALID_RESPONSE'
    );
  }
  const usageMeta = data.usageMetadata || {};
  return {
    text,
    usage: {
      promptTokens: usageMeta.promptTokenCount || 0,
      outputTokens: usageMeta.candidatesTokenCount || 0,
    },
  };
}

async function callOpenAICompatible({
  url,
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  timeoutMs,
  temperature = 0,
  maxOutputTokens = 200,
  extraHeaders = {},
}) {
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        temperature,
        max_tokens: maxOutputTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    timeoutMs
  );

  if (!res.ok) {
    const err = new AppError(
      'AI provider returned an error. Please try again.',
      503,
      res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_UNAVAILABLE'
    );
    err.providerStatus = res.status;
    const ra = Number(res.headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) err.retryAfterSeconds = ra;
    throw err;
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new AppError(
      'AI provider returned an empty response.',
      503,
      'AI_INVALID_RESPONSE'
    );
  }
  return {
    text,
    usage: {
      promptTokens: data?.usage?.prompt_tokens || 0,
      outputTokens: data?.usage?.completion_tokens || 0,
    },
  };
}

/**
 * Invokes the configured LLM provider with strict structured JSON output,
 * channel-isolated concurrency, timeout protection, and at most one transient retry.
 */
export async function generateStructuredJSON({
  systemPrompt,
  userPrompt,
  responseSchema = null,
  channel = 'interactive',
  temperature = 0,
  maxOutputTokens = 200,
  timeoutMs = null,
}) {
  const config = getActiveAIConfig();
  const effectiveTimeoutMs = timeoutMs ?? config.timeoutMs;
  const limit =
    channel === 'commentary' ? config.commentaryMaxConcurrency : config.maxConcurrency;

  if (testProviderOverride) {
    return withConcurrencySlot(channel, limit, async () => {
      const raw = await testProviderOverride({
        systemPrompt,
        userPrompt,
        responseSchema,
        channel,
        temperature,
        maxOutputTokens,
        timeoutMs: effectiveTimeoutMs,
        config,
      });
      return {
        rawText: typeof raw === 'string' ? raw : JSON.stringify(raw),
        provider: config.provider,
        model: config.model,
        usage: { promptTokens: 0, outputTokens: 0 },
      };
    });
  }

  if (!config.apiKey) {
    throw new AppError(
      'AI service is not configured on this server. Set AI_API_KEY in server/.env.',
      503,
      'MODERATION_NOT_CONFIGURED'
    );
  }

  return withConcurrencySlot(channel, limit, async () => {
    const invokeOnce = () => {
      if (config.provider === 'gemini') {
        return callGemini({
          apiKey: config.apiKey,
          model: config.model,
          systemPrompt,
          userPrompt,
          responseSchema,
          timeoutMs: effectiveTimeoutMs,
          temperature,
          maxOutputTokens,
        });
      }
      if (config.provider === 'groq') {
        return callOpenAICompatible({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: config.apiKey,
          model: config.model,
          systemPrompt,
          userPrompt,
          timeoutMs: effectiveTimeoutMs,
          temperature,
          maxOutputTokens,
        });
      }
      if (config.provider === 'openrouter') {
        return callOpenAICompatible({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: config.apiKey,
          model: config.model,
          systemPrompt,
          userPrompt,
          timeoutMs: effectiveTimeoutMs,
          temperature,
          maxOutputTokens,
          extraHeaders: {
            'HTTP-Referer': 'https://krikbuzz-live.local',
            'X-Title': 'Krikbuzz Live',
          },
        });
      }
      throw new AppError(
        `Unsupported AI provider: ${config.provider}`,
        503,
        'MODERATION_NOT_CONFIGURED'
      );
    };

    try {
      const result = await invokeOnce();
      return {
        rawText: result.text,
        provider: config.provider,
        model: config.model,
        usage: result.usage,
      };
    } catch (err) {
      // Retry at most once ONLY for transient provider 5xx errors on interactive channel
      if (
        channel === 'interactive' &&
        err?.providerStatus &&
        err.providerStatus >= 500 &&
        err.providerStatus < 600
      ) {
        const result = await invokeOnce();
        return {
          rawText: result.text,
          provider: config.provider,
          model: config.model,
          usage: result.usage,
        };
      }
      throw err;
    }
  });
}
