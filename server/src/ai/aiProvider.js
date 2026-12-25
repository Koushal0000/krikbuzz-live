import { getEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';

/**
 * Sole Groq AI provider abstraction for Krikbuzz Live (`openai/gpt-oss-20b` default).
 *
 * Serves:
 *   - Interactive (highest priority): Chat moderation & Ask the Match Q&A
 *   - Background (quota-reserved): Batched ball commentary & innings summaries
 *
 * Never exposes API keys in logs, URLs, or frontend responses.
 * Uses native Node `fetch`, strict JSON Schema structured outputs, live
 * `x-ratelimit-*` header tracking, and hard interactive quota reservation.
 */

export const GROQ_PROVIDER = 'groq';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';
const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';

let testProviderOverride = null;

// Separate concurrency pools so background commentary NEVER blocks interactive calls.
const pools = {
  interactive: { active: 0, queue: [] },
  commentary: { active: 0, queue: [] },
};

const INTERACTIVE_QUIET_WINDOW_MS = 4000;
const INTERACTIVE_RETRY_DELAYS_MS = Object.freeze([450, 1000]);
const MAX_INTERACTIVE_RETRY_AFTER_SECONDS = 2;
const MAX_INTERACTIVE_RETRY_ELAPSED_MS = 10000;
const SHARED_RATE_LIMIT_MIN_COOLDOWN_MS = 5000;
const SHARED_RATE_LIMIT_DEFAULT_COOLDOWN_MS = 15000;
const SHARED_RATE_LIMIT_MAX_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const REASONING_MIN_COMPLETION_TOKENS = 768;

let activeInteractiveCount = 0;
let lastInteractiveFinishedAt = 0;
let rateLimitUntil = 0;

// Live Groq rate-limit header snapshot captured from every API response
let quotaSnapshot = null;

function resetRuntimeState() {
  activeInteractiveCount = 0;
  lastInteractiveFinishedAt = 0;
  rateLimitUntil = 0;
  quotaSnapshot = null;
}

/**
 * Parses Go-style duration strings used by Groq rate-limit headers
 * (e.g. "14m24s", "2.01s", "1h5m10s", "250ms") into seconds.
 */
export function parseDurationSeconds(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const plain = Number(raw);
  if (Number.isFinite(plain) && plain > 0) return plain;

  const regex = /(\d+(?:\.\d+)?)(h|ms|m|s)/gi;
  let total = 0;
  let matched = false;
  let m;
  while ((m = regex.exec(raw)) !== null) {
    matched = true;
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'h') total += n * 3600;
    else if (unit === 'm') total += n * 60;
    else if (unit === 's') total += n;
    else if (unit === 'ms') total += n / 1000;
  }
  return matched && total > 0 ? total : null;
}

function captureQuotaHeaders(headers, now = Date.now()) {
  if (!headers?.get) return;
  const limitReq = Number(headers.get('x-ratelimit-limit-requests'));
  const remReq = Number(headers.get('x-ratelimit-remaining-requests'));
  const resetReqSec = parseDurationSeconds(headers.get('x-ratelimit-reset-requests'));
  const limitTok = Number(headers.get('x-ratelimit-limit-tokens'));
  const remTok = Number(headers.get('x-ratelimit-remaining-tokens'));
  const resetTokSec = parseDurationSeconds(headers.get('x-ratelimit-reset-tokens'));

  if (!Number.isFinite(remReq) && !Number.isFinite(remTok)) return;

  quotaSnapshot = {
    limitRequests: Number.isFinite(limitReq) ? limitReq : null,
    remainingRequests: Number.isFinite(remReq) ? remReq : null,
    resetRequestsAtMs: resetReqSec ? now + Math.round(resetReqSec * 1000) : null,
    limitTokens: Number.isFinite(limitTok) ? limitTok : null,
    remainingTokens: Number.isFinite(remTok) ? remTok : null,
    resetTokensAtMs: resetTokSec ? now + Math.round(resetTokSec * 1000) : null,
    updatedAt: new Date(now).toISOString(),
  };
}

export function getQuotaSnapshot(now = Date.now()) {
  if (!quotaSnapshot) return null;
  const reqResetElapsed =
    quotaSnapshot.resetRequestsAtMs !== null && now >= quotaSnapshot.resetRequestsAtMs;
  const tokResetElapsed =
    quotaSnapshot.resetTokensAtMs !== null && now >= quotaSnapshot.resetTokensAtMs;
  return {
    ...quotaSnapshot,
    requestsWindowReset: reqResetElapsed,
    tokensWindowReset: tokResetElapsed,
  };
}

/**
 * Converts our uppercase schema descriptor (`OBJECT`/`STRING`/etc.)
 * into standard strict JSON Schema accepted by Groq `response_format: json_schema`.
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
 * Determines whether background commentary or innings summaries must defer
 * to preserve quota and responsiveness for interactive chat moderation & Q&A.
 */
export function getBackgroundQuotaSkipReason(now = Date.now(), { skipQuietWindow = false } = {}) {
  if (activeInteractiveCount > 0) return 'interactive_active';
  if (now < rateLimitUntil) return 'rate_limit_cooldown';
  if (
    !skipQuietWindow &&
    lastInteractiveFinishedAt > 0 &&
    now - lastInteractiveFinishedAt < INTERACTIVE_QUIET_WINDOW_MS
  ) {
    return 'interactive_quiet_window';
  }

  const env = getEnv();
  if (quotaSnapshot) {
    const reqActive =
      quotaSnapshot.resetRequestsAtMs === null || now < quotaSnapshot.resetRequestsAtMs;
    const tokActive =
      quotaSnapshot.resetTokensAtMs === null || now < quotaSnapshot.resetTokensAtMs;

    if (
      reqActive &&
      quotaSnapshot.remainingRequests !== null &&
      quotaSnapshot.remainingRequests <= env.AI_INTERACTIVE_RESERVE_RPD
    ) {
      return 'interactive_quota_reserved';
    }
    if (
      tokActive &&
      quotaSnapshot.remainingTokens !== null &&
      quotaSnapshot.remainingTokens <= env.AI_INTERACTIVE_RESERVE_TPM
    ) {
      return 'interactive_token_reserved';
    }
  }
  return null;
}

export function getCommentaryYieldReason(now = Date.now()) {
  return getBackgroundQuotaSkipReason(now);
}

export function shouldYieldCommentary(now = Date.now()) {
  return getBackgroundQuotaSkipReason(now) !== null;
}

export function syncRateLimitUntil(untilMs) {
  if (!Number.isFinite(untilMs) || untilMs <= Date.now()) return;
  rateLimitUntil = Math.max(rateLimitUntil, untilMs);
}

export function clearRateLimit() {
  rateLimitUntil = 0;
}

export function isRateLimitCoolingDown(now = Date.now()) {
  return now < rateLimitUntil;
}

function noteRateLimit(retryAfterSeconds = null) {
  const rawMs =
    Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : SHARED_RATE_LIMIT_DEFAULT_COOLDOWN_MS;
  const boundedMs = Math.max(
    SHARED_RATE_LIMIT_MIN_COOLDOWN_MS,
    Math.min(SHARED_RATE_LIMIT_MAX_COOLDOWN_MS, Math.round(rawMs))
  );
  rateLimitUntil = Math.max(rateLimitUntil, Date.now() + boundedMs);
}

/**
 * Test-only helpers strictly restricted to `NODE_ENV === 'test'`.
 */
export function setAIProviderOverride(handler) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('AI provider override is strictly restricted to NODE_ENV=test.');
  }
  testProviderOverride = handler;
}

export function resetAIProviderOverride() {
  testProviderOverride = null;
  resetRuntimeState();
}

export function resetAIPriorityStateForTests() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('AI priority reset is strictly restricted to NODE_ENV=test.');
  }
  resetRuntimeState();
}

export function setQuotaSnapshotForTests(snapshot) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Quota snapshot override is strictly restricted to NODE_ENV=test.');
  }
  quotaSnapshot = snapshot;
}

function scrubSecretText(raw, apiKey) {
  let text = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim();
  if (apiKey) {
    text = text.split(apiKey).join('[REDACTED]');
  }
  text = text
    .replace(/gsk_[A-Za-z0-9._-]+/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  return text.slice(0, 160);
}

async function parseProviderError(res, apiKey) {
  let statusText = '';
  let errorCode = null;
  let reason = '';
  const retryAfterSeconds =
    parseDurationSeconds(res.headers?.get?.('retry-after')) ||
    parseDurationSeconds(res.headers?.get?.('x-ratelimit-reset-requests'));

  try {
    const rawBody = (await res.text()).slice(0, 2000);
    if (rawBody) {
      const parsed = JSON.parse(rawBody);
      const errObj = parsed?.error || parsed;
      if (typeof errObj?.type === 'string') statusText = errObj.type.slice(0, 64);
      else if (typeof errObj?.status === 'string') statusText = errObj.status.slice(0, 64);
      if (errObj?.code !== undefined) errorCode = String(errObj.code).slice(0, 32);
      if (typeof errObj?.message === 'string') reason = scrubSecretText(errObj.message, apiKey);
    }
  } catch {
    // Non-JSON or unreadable error body — rely on HTTP status only.
  }

  return { statusText, errorCode, reason, retryAfterSeconds };
}

function logSanitizedProviderError({ model, channel, httpStatus, info }) {
  const parts = [
    `[ai] provider=${GROQ_PROVIDER}`,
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

export function getActiveAIConfig() {
  const env = getEnv();
  return {
    provider: GROQ_PROVIDER,
    model: env.AI_MODEL?.trim() || DEFAULT_GROQ_MODEL,
    apiKey: env.AI_API_KEY?.trim() || '',
    timeoutMs: env.AI_TIMEOUT_MS || 8000,
    maxConcurrency: env.AI_MAX_CONCURRENCY || 10,
    commentaryMaxConcurrency: env.AI_COMMENTARY_CONCURRENCY || 1,
    interactiveReserveRpd: env.AI_INTERACTIVE_RESERVE_RPD,
    interactiveReserveTpm: env.AI_INTERACTIVE_RESERVE_TPM,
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
        'AI service timed out. Please try again.',
        503,
        'MODERATION_TIMEOUT'
      );
    }
    throw new AppError(
      'Unable to reach AI service. Please try again.',
      503,
      'MODERATION_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq({
  apiKey,
  model,
  channel = 'interactive',
  systemPrompt,
  userPrompt,
  responseSchema = null,
  timeoutMs,
  temperature = 0,
  maxOutputTokens = 200,
}) {
  const stdSchema = toStandardJsonSchema(responseSchema);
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

  const isReasoningModel = /^openai\/gpt-oss-/i.test(model);
  const requestBody = {
    model,
    temperature,
    response_format: responseFormat,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  if (isReasoningModel) {
    // Reasoning models count internal thinking tokens against max_completion_tokens;
    // low effort keeps moderation/Q&A fast and prevents empty truncated content.
    requestBody.reasoning_effort = 'low';
    requestBody.max_completion_tokens = Math.max(maxOutputTokens, REASONING_MIN_COMPLETION_TOKENS);
  } else {
    requestBody.max_completion_tokens = maxOutputTokens;
  }

  const res = await fetchWithTimeout(
    GROQ_CHAT_COMPLETIONS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
    },
    timeoutMs
  );

  // Capture live Groq rate-limit headers on BOTH success and 429 responses
  captureQuotaHeaders(res.headers);

  if (!res.ok) {
    const info = await parseProviderError(res, apiKey);
    logSanitizedProviderError({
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
 * Invokes Groq with strict structured JSON output, interactive priority tracking,
 * live quota header capture, timeout protection, and bounded retry backoff.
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
  const config = getActiveAIConfig();
  const effectiveTimeoutMs = timeoutMs ?? config.timeoutMs;
  const limit =
    channel === 'commentary' ? config.commentaryMaxConcurrency : config.maxConcurrency;
  const isInteractive = channel !== 'commentary';

  const executeWithRetries = async (invokeOnce, startedAt) => {
    const maxRetries = isInteractive ? retryDelaysMs.length : 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await invokeOnce();
      } catch (err) {
        if (err?.providerStatus === 429 || err?.code === 'AI_RATE_LIMITED') {
          noteRateLimit(err?.retryAfterSeconds);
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
      if (isInteractive) activeInteractiveCount += 1;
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
          activeInteractiveCount = Math.max(0, activeInteractiveCount - 1);
          lastInteractiveFinishedAt = Date.now();
        }
      }
    });
  }

  if (!config.apiKey) {
    throw new AppError(
      'Groq AI service is not configured on this server. Set AI_API_KEY in server/.env.',
      503,
      'MODERATION_NOT_CONFIGURED'
    );
  }

  return withConcurrencySlot(channel, limit, async () => {
    if (isInteractive) activeInteractiveCount += 1;
    const startedAt = Date.now();
    try {
      const result = await executeWithRetries(
        () =>
          callGroq({
            apiKey: config.apiKey,
            model: config.model,
            channel,
            systemPrompt,
            userPrompt,
            responseSchema,
            timeoutMs: effectiveTimeoutMs,
            temperature,
            maxOutputTokens,
          }),
        startedAt
      );
      return {
        rawText: result.text,
        provider: config.provider,
        model: config.model,
        usage: result.usage,
      };
    } finally {
      if (isInteractive) {
        activeInteractiveCount = Math.max(0, activeInteractiveCount - 1);
        lastInteractiveFinishedAt = Date.now();
      }
    }
  });
}
