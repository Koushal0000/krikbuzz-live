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
  groq: 'openai/gpt-oss-20b',
  openrouter: 'google/gemini-2.5-flash-lite',
});

let testProviderOverride = null;

// Separate concurrency pools so background commentary NEVER starves
// interactive chat moderation or user-initiated Ask the Match Q&A.
const pools = {
  interactive: { active: 0, queue: [] },
  commentary: { active: 0, queue: [] },
};

// Per-provider priority & quota protection state.
// - When both channels share the same provider (e.g. both Gemini), background
//   commentary yields whenever interactive traffic is active, inside a short
//   quiet window afterward, or after HTTP 429.
// - When channels use distinct providers (e.g. Groq interactive + Gemini
//   commentary), a Gemini daily quota cooldown (e.g. 69148s) NEVER blocks Groq,
//   and Groq interactive calls NEVER pause Gemini.
const INTERACTIVE_QUIET_WINDOW_MS = 4000;
const INTERACTIVE_RETRY_DELAYS_MS = Object.freeze([450, 1000]);
const MAX_INTERACTIVE_RETRY_AFTER_SECONDS = 2;
const MAX_INTERACTIVE_RETRY_ELAPSED_MS = 10000;
const SHARED_RATE_LIMIT_MIN_COOLDOWN_MS = 5000;
const SHARED_RATE_LIMIT_DEFAULT_COOLDOWN_MS = 15000;
const SHARED_RATE_LIMIT_MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const REASONING_MIN_COMPLETION_TOKENS = 768;

const providerStates = new Map();

function getProviderState(provider) {
  const key = String(provider || 'gemini');
  let st = providerStates.get(key);
  if (!st) {
    st = { activeInteractiveCount: 0, lastInteractiveFinishedAt: 0, rateLimitUntil: 0 };
    providerStates.set(key, st);
  }
  return st;
}

function resetPriorityState() {
  providerStates.clear();
}

/**
 * Converts our Gemini-style uppercase response schema (`OBJECT`/`STRING`/etc.)
 * into standard strict JSON Schema accepted by Groq/OpenAI-compatible APIs.
 */
export function toStandardJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') return null;
  const rawType = typeof schema.type === 'string' ? schema.type.toLowerCase() : 'object';
  const out = { type: rawType };

  if (Array.isArray(schema.enum)) {
    out.enum = schema.enum;
  }
  if (rawType === 'object' && schema.properties && typeof schema.properties === 'object') {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = toStandardJsonSchema(v);
    }
    if (Array.isArray(schema.required)) {
      out.required = schema.required;
    }
    out.additionalProperties = false;
  }
  if (rawType === 'array' && schema.items) {
    out.items = toStandardJsonSchema(schema.items);
  }
  return out;
}

/**
 * Returns the reason background commentary should yield right now, or `null`
 * if the commentary provider's quota is clear for a background batch.
 */
export function getCommentaryYieldReason(now = Date.now(), commentaryProvider = null) {
  const provider = commentaryProvider || getActiveAIConfig('commentary').provider;
  const st = getProviderState(provider);
  if (st.activeInteractiveCount > 0) return 'interactive_active';
  if (now < st.rateLimitUntil) return 'shared_rate_limit_cooldown';
  if (
    st.lastInteractiveFinishedAt > 0 &&
    now - st.lastInteractiveFinishedAt < INTERACTIVE_QUIET_WINDOW_MS
  ) {
    return 'interactive_quiet_window';
  }
  return null;
}

export function shouldYieldCommentary(now = Date.now(), commentaryProvider = null) {
  return getCommentaryYieldReason(now, commentaryProvider) !== null;
}

export function syncProviderRateLimitUntil(provider, untilMs) {
  if (!Number.isFinite(untilMs) || untilMs <= Date.now()) return;
  const st = getProviderState(provider);
  st.rateLimitUntil = Math.max(st.rateLimitUntil, untilMs);
}

export function clearProviderRateLimit(provider) {
  const st = getProviderState(provider);
  st.rateLimitUntil = 0;
}

export function isProviderCoolingDown(provider, now = Date.now()) {
  return now < getProviderState(provider).rateLimitUntil;
}

function noteRateLimit(provider, retryAfterSeconds = null) {
  const st = getProviderState(provider);
  const rawMs =
    Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : SHARED_RATE_LIMIT_DEFAULT_COOLDOWN_MS;
  const boundedMs = Math.max(
    SHARED_RATE_LIMIT_MIN_COOLDOWN_MS,
    Math.min(SHARED_RATE_LIMIT_MAX_COOLDOWN_MS, Math.round(rawMs))
  );
  st.rateLimitUntil = Math.max(st.rateLimitUntil, Date.now() + boundedMs);
}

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
  resetPriorityState();
}

export function resetAIPriorityStateForTests() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('AI priority reset is strictly restricted to NODE_ENV=test.');
  }
  resetPriorityState();
}

function scrubSecretText(raw, apiKey) {
  let text = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim();
  if (apiKey) {
    text = text.split(apiKey).join('[REDACTED]');
  }
  text = text
    .replace(/gsk_[A-Za-z0-9._-]+/g, '[REDACTED]')
    .replace(/AQ\.[A-Za-z0-9._-]+/g, '[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  return text.slice(0, 160);
}

function parseRetryAfterHeader(value) {
  if (!value) return null;
  const num = Number(String(value).trim());
  if (Number.isFinite(num) && num > 0) return num;
  return null;
}

async function parseProviderError(res, apiKey) {
  let statusText = '';
  let errorCode = null;
  let reason = '';
  let retryAfterSeconds = parseRetryAfterHeader(res.headers?.get?.('retry-after'));

  try {
    const rawBody = (await res.text()).slice(0, 2000);
    if (rawBody) {
      const parsed = JSON.parse(rawBody);
      const errObj = parsed?.error || parsed;
      if (typeof errObj?.status === 'string') statusText = errObj.status.slice(0, 64);
      if (errObj?.code !== undefined) errorCode = String(errObj.code).slice(0, 32);
      if (typeof errObj?.message === 'string') reason = scrubSecretText(errObj.message, apiKey);
      if (!retryAfterSeconds && Array.isArray(errObj?.details)) {
        const retryInfo = errObj.details.find(
          (d) => typeof d?.retryDelay === 'string' || String(d?.['@type'] || '').includes('RetryInfo')
        );
        const match = /^(\d+(?:\.\d+)?)s$/i.exec(String(retryInfo?.retryDelay || '').trim());
        if (match) {
          const parsedDelay = Number(match[1]);
          if (Number.isFinite(parsedDelay) && parsedDelay > 0) retryAfterSeconds = parsedDelay;
        }
      }
    }
  } catch {
    // Non-JSON or unreadable error body — rely on HTTP status only.
  }

  return { statusText, errorCode, reason, retryAfterSeconds };
}

function logSanitizedProviderError({ provider, model, channel, httpStatus, info }) {
  const parts = [
    `[ai] provider=${provider}`,
    `model=${model}`,
    `channel=${channel}`,
    `httpStatus=${httpStatus}`,
  ];
  if (info.statusText) parts.push(`status=${info.statusText}`);
  if (info.errorCode) parts.push(`code=${info.errorCode}`);
  if (info.retryAfterSeconds) parts.push(`retryAfter=${info.retryAfterSeconds}s`);
  if (info.reason) parts.push(`reason="${info.reason}"`);
  console.warn(parts.join(' '));
}

function buildProviderHttpError({ httpStatus, info }) {
  const isRateLimit = httpStatus === 429;
  const err = new AppError(
    isRateLimit
      ? 'AI service is momentarily busy. Please try again in a few seconds.'
      : 'AI provider is temporarily unavailable. Please try again.',
    503,
    isRateLimit ? 'AI_RATE_LIMITED' : 'AI_UNAVAILABLE'
  );
  err.providerStatus = httpStatus;
  if (info.statusText) err.providerReason = info.statusText;
  if (info.retryAfterSeconds) err.retryAfterSeconds = info.retryAfterSeconds;
  return err;
}

function waitWithJitter(baseMs) {
  const jittered = Math.max(0, Math.round(baseMs * (0.85 + Math.random() * 0.3)));
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, jittered);
    timer.unref?.();
  });
}

function isRetryableInteractiveError(err, elapsedMs) {
  if (elapsedMs >= MAX_INTERACTIVE_RETRY_ELAPSED_MS) return false;
  const status = err?.providerStatus;
  if (status && status >= 500 && status < 600) return true;
  if (status === 429 || err?.code === 'AI_RATE_LIMITED') {
    return !err?.retryAfterSeconds || err.retryAfterSeconds <= MAX_INTERACTIVE_RETRY_AFTER_SECONDS;
  }
  return false;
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

export function getActiveAIConfig(channel = 'interactive') {
  const env = getEnv();
  const baseProvider = env.AI_PROVIDER || 'gemini';
  const baseModel = env.AI_MODEL?.trim() || DEFAULT_MODELS[baseProvider] || DEFAULT_MODELS.gemini;
  const baseKey = env.AI_API_KEY?.trim() || '';

  const isCommentary = channel === 'commentary';
  const overrideProvider = isCommentary ? env.AI_COMMENTARY_PROVIDER : env.AI_INTERACTIVE_PROVIDER;
  const overrideKey = (isCommentary ? env.AI_COMMENTARY_API_KEY : env.AI_INTERACTIVE_API_KEY)?.trim() || '';
  const overrideModel = (isCommentary ? env.AI_COMMENTARY_MODEL : env.AI_INTERACTIVE_MODEL)?.trim() || '';

  const provider = overrideProvider || baseProvider;
  // Never fall back to a base provider's API key when the channel switches to a different provider
  const apiKey = overrideKey || (provider === baseProvider ? baseKey : '');
  const model =
    overrideModel ||
    (provider === baseProvider ? baseModel : DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini);

  return {
    provider,
    model,
    apiKey,
    timeoutMs: env.AI_TIMEOUT_MS || 8000,
    maxConcurrency: env.AI_MAX_CONCURRENCY || 10,
    commentaryMaxConcurrency: env.AI_COMMENTARY_CONCURRENCY || 1,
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
  channel = 'interactive',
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
    const info = await parseProviderError(res, apiKey);
    logSanitizedProviderError({
      provider: 'gemini',
      model,
      channel,
      httpStatus: res.status,
      info,
    });
    throw buildProviderHttpError({ httpStatus: res.status, info });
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
  provider = 'openai-compatible',
  channel = 'interactive',
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  responseSchema = null,
  timeoutMs,
  temperature = 0,
  maxOutputTokens = 200,
  extraHeaders = {},
}) {
  const isGroqReasoning = provider === 'groq' && /^openai\/gpt-oss-/i.test(model);
  const stdSchema = provider === 'groq' ? toStandardJsonSchema(responseSchema) : null;
  const responseFormat = stdSchema
    ? {
        type: 'json_schema',
        json_schema: {
          name: 'krikbuzz_structured_response',
          strict: true,
          schema: stdSchema,
        },
      }
    : { type: 'json_object' };

  const requestBody = {
    model,
    temperature,
    response_format: responseFormat,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  if (isGroqReasoning) {
    // Reasoning models count internal thinking tokens against max_completion_tokens;
    // low effort keeps moderation/Q&A fast and prevents empty truncated content.
    requestBody.reasoning_effort = 'low';
    requestBody.max_completion_tokens = Math.max(maxOutputTokens, REASONING_MIN_COMPLETION_TOKENS);
  } else if (provider === 'groq') {
    requestBody.max_completion_tokens = maxOutputTokens;
  } else {
    requestBody.max_tokens = maxOutputTokens;
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify(requestBody),
    },
    timeoutMs
  );

  if (!res.ok) {
    const info = await parseProviderError(res, apiKey);
    logSanitizedProviderError({
      provider,
      model,
      channel,
      httpStatus: res.status,
      info,
    });
    throw buildProviderHttpError({ httpStatus: res.status, info });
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
 * channel-isolated concurrency, interactive priority tracking, timeout
 * protection, and bounded exponential backoff retries on transient errors.
 */
export async function generateStructuredJSON({
  systemPrompt,
  userPrompt,
  responseSchema = null,
  channel = 'interactive',
  temperature = 0,
  maxOutputTokens = 200,
  timeoutMs = null,
  retryDelaysMs = INTERACTIVE_RETRY_DELAYS_MS,
}) {
  const config = getActiveAIConfig(channel);
  const effectiveTimeoutMs = timeoutMs ?? config.timeoutMs;
  const limit =
    channel === 'commentary' ? config.commentaryMaxConcurrency : config.maxConcurrency;
  const isInteractive = channel !== 'commentary';
  const providerState = getProviderState(config.provider);

  const executeWithRetries = async (invokeOnce, startedAt) => {
    const maxRetries = isInteractive ? retryDelaysMs.length : 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await invokeOnce();
      } catch (err) {
        if (err?.providerStatus === 429 || err?.code === 'AI_RATE_LIMITED') {
          noteRateLimit(config.provider, err?.retryAfterSeconds);
        }
        const elapsedMs = Date.now() - startedAt;
        if (
          isInteractive &&
          attempt < maxRetries &&
          isRetryableInteractiveError(err, elapsedMs)
        ) {
          const hintedMs =
            err?.retryAfterSeconds && err.retryAfterSeconds > 0
              ? err.retryAfterSeconds * 1000
              : 0;
          const delayMs = Math.max(retryDelaysMs[attempt] ?? 450, hintedMs);
          await waitWithJitter(delayMs);
          continue;
        }
        throw err;
      }
    }
  };

  if (testProviderOverride) {
    return withConcurrencySlot(channel, limit, async () => {
      if (isInteractive) providerState.activeInteractiveCount += 1;
      const startedAt = Date.now();
      try {
        const raw = await executeWithRetries(
          () =>
            testProviderOverride({
              systemPrompt,
              userPrompt,
              responseSchema,
              channel,
              temperature,
              maxOutputTokens,
              timeoutMs: effectiveTimeoutMs,
              config,
            }),
          startedAt
        );
        return {
          rawText: typeof raw === 'string' ? raw : JSON.stringify(raw),
          provider: config.provider,
          model: config.model,
          usage: { promptTokens: 0, outputTokens: 0 },
        };
      } finally {
        if (isInteractive) {
          providerState.activeInteractiveCount = Math.max(
            0,
            providerState.activeInteractiveCount - 1
          );
          providerState.lastInteractiveFinishedAt = Date.now();
        }
      }
    });
  }

  if (!config.apiKey) {
    const keyVar =
      channel === 'commentary' ? 'AI_COMMENTARY_API_KEY / AI_API_KEY' : 'AI_INTERACTIVE_API_KEY / AI_API_KEY';
    throw new AppError(
      `AI service is not configured for ${config.provider}. Set ${keyVar} in server/.env.`,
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
          channel,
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
          provider: 'groq',
          channel,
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
      if (config.provider === 'openrouter') {
        return callOpenAICompatible({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          provider: 'openrouter',
          channel,
          apiKey: config.apiKey,
          model: config.model,
          systemPrompt,
          userPrompt,
          responseSchema,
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

    if (isInteractive) providerState.activeInteractiveCount += 1;
    const startedAt = Date.now();
    try {
      const result = await executeWithRetries(invokeOnce, startedAt);
      return {
        rawText: result.text,
        provider: config.provider,
        model: config.model,
        usage: result.usage,
      };
    } finally {
      if (isInteractive) {
        providerState.activeInteractiveCount = Math.max(
          0,
          providerState.activeInteractiveCount - 1
        );
        providerState.lastInteractiveFinishedAt = Date.now();
      }
    }
  });
}
