import crypto from 'node:crypto';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { DEMO_MATCH_ID, PLAYER_BY_ID } from '../cricket/cricketConstants.js';
import { formatOvers } from '../cricket/statistics.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { matchEventBus } from '../services/matchEventBus.js';
import {
  clearRateLimit,
  generateStructuredJSON,
  getBackgroundQuotaSkipReason,
  getQuotaSnapshot,
  GROQ_PROVIDER,
  syncRateLimitUntil,
} from './aiProvider.js';

const CLAIM_LEASE_MS = 60 * 1000;
const MAX_COMMENTARY_LENGTH = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Atomically reserves one slot in the shared rolling 24h background quota
 * (`Match.commentaryDailyUsage`) using a single MongoDB aggregation-pipeline
 * `findOneAndUpdate`. Safe across concurrent commentary + innings-summary calls
 * AND across server restarts/sleep cycles.
 */
export async function tryReserveBackgroundDailyQuota(
  matchId = DEMO_MATCH_ID,
  maxRpd = null,
  nowMs = Date.now()
) {
  const limit = maxRpd ?? getEnv().AI_COMMENTARY_MAX_RPD;
  const cutoff = new Date(nowMs - DAY_MS);
  const nowDate = new Date(nowMs);

  const updated = await Match.findOneAndUpdate(
    {
      matchId,
      $or: [
        { 'commentaryDailyUsage.windowStart': null },
        { 'commentaryDailyUsage.windowStart': { $exists: false } },
        { 'commentaryDailyUsage.windowStart': { $lte: cutoff } },
        { 'commentaryDailyUsage.count': { $lt: limit } },
      ],
    },
    [
      {
        $set: {
          commentaryDailyUsage: {
            $cond: [
              {
                $or: [
                  { $eq: [{ $ifNull: ['$commentaryDailyUsage.windowStart', null] }, null] },
                  { $lte: ['$commentaryDailyUsage.windowStart', cutoff] },
                ],
              },
              { windowStart: nowDate, count: 1 },
              {
                windowStart: '$commentaryDailyUsage.windowStart',
                count: { $add: [{ $ifNull: ['$commentaryDailyUsage.count', 0] }, 1] },
              },
            ],
          },
        },
      },
    ],
    { new: true }
  )
    .select('commentaryDailyUsage')
    .lean();

  if (!updated) {
    return { allowed: false, count: limit, windowStartMs: null };
  }

  return {
    allowed: true,
    count: updated.commentaryDailyUsage.count,
    windowStartMs: new Date(updated.commentaryDailyUsage.windowStart).getTime(),
  };
}

/**
 * Atomically initializes and returns the persistent one-time activation boundary
 * (`Match.commentaryActivationSeq`).
 *
 * Pre-M6 historical balls below this seq are deliberately excluded, while every
 * eligible ball created at or after activation is NEVER abandoned across restarts.
 */
export async function ensureCommentaryActivationSeq(matchId = DEMO_MATCH_ID) {
  const existing = await Match.findOne({ matchId })
    .select('lastSeq commentaryActivationSeq')
    .lean();
  if (!existing) return 1;

  if (Number.isInteger(existing.commentaryActivationSeq) && existing.commentaryActivationSeq >= 1) {
    return existing.commentaryActivationSeq;
  }

  const initialSeq = Math.max(1, (existing.lastSeq || 0) - 5);
  const updated = await Match.findOneAndUpdate(
    {
      matchId,
      $or: [
        { commentaryActivationSeq: null },
        { commentaryActivationSeq: { $exists: false } },
      ],
    },
    { $set: { commentaryActivationSeq: initialSeq } },
    { new: true }
  )
    .select('commentaryActivationSeq')
    .lean();

  if (updated?.commentaryActivationSeq) {
    return updated.commentaryActivationSeq;
  }

  // Another concurrent startup set it first — re-read authoritative value
  const reread = await Match.findOne({ matchId }).select('commentaryActivationSeq').lean();
  return reread?.commentaryActivationSeq || initialSeq;
}

const batchResponseSchema = z
  .object({
    commentaries: z.array(
      z
        .object({
          seq: z.number().int().positive(),
          commentary: z.string().trim().min(5).max(MAX_COMMENTARY_LENGTH),
        })
        .strict()
    ),
  })
  .strict();

const COMMENTARY_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['commentaries'],
  properties: {
    commentaries: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['seq', 'commentary'],
        properties: {
          seq: { type: 'INTEGER' },
          commentary: { type: 'STRING' },
        },
      },
    },
  },
};

const COMMENTARY_SYSTEM_PROMPT = `You are a concise, factual cricket commentator for Krikbuzz Live.

For EACH delivery in the input JSON array, write ONE crisp, natural broadcast commentary line (max 140 characters).

STRICT GROUNDING RULES:
- Use ONLY facts explicitly supplied for each delivery: seq, innings, over, batter, bowler, batterRuns, extraType, extraRuns, totalRuns, wicket, wicketType, dismissed, score.
- NEVER invent shot direction (e.g. "over long-on", "through covers"), fielding positions, bowling speed, pitch behavior, crowd reaction, player emotions, weather, or extra match stats.
- Match each output strictly to its exact input seq. Do NOT skip, merge, or duplicate any seq.
- Return plain text only (no HTML, no markdown).

Examples:
- Six: "SIX! Rao adds six runs off Verma. Mumbai move to 84/3."
- Wicket: "OUT! Verma dismisses Rao (caught). Mumbai are 84/4."
- Dot: "Dot ball from Verma to Rao. Score stays 84/3."
- Wide: "Wide ball from Verma. One extra run takes Mumbai to 85/3."`;

/**
 * Projects ONLY authoritative persisted fields into a compact LLM input record.
 */
export function toCompactBallFact(ballDoc) {
  const b = typeof ballDoc.toObject === 'function' ? ballDoc.toObject() : ballDoc;
  return {
    seq: b.seq,
    innings: b.innings,
    over: formatOvers(b.resultingLegalBalls),
    batter: PLAYER_BY_ID[b.strikerId]?.name || b.strikerId,
    bowler: PLAYER_BY_ID[b.bowlerId]?.name || b.bowlerId,
    batterRuns: b.batterRuns,
    extraType: b.extraType ?? null,
    extraRuns: b.extraRuns ?? 0,
    totalRuns: b.totalRuns,
    wicket: Boolean(b.wicket),
    wicketType: b.wicketType ?? null,
    dismissed: b.dismissedPlayerId ? PLAYER_BY_ID[b.dismissedPlayerId]?.name || b.dismissedPlayerId : null,
    score: `${b.resultingScore}/${b.resultingWickets}`,
  };
}

/**
 * Deterministic factual guardrails around LLM commentary output.
 * Note: Automated checks catch obvious event/run contradictions, unknown/duplicate/missing
 * sequence IDs, and HTML injection, but cannot mathematically prove zero nuance hallucination.
 */
export function hasFactualContradiction(text, fact) {
  const lower = text.toLowerCase();

  // Reject HTML tags
  if (/<[^>]+>/.test(text)) return true;

  // Non-wicket delivery MUST NOT claim a dismissal
  if (!fact.wicket && /\b(dismissed|is out|caught out|bowled him|lbw|stumped|wicket falls)\b/i.test(lower)) {
    return true;
  }

  // Wicket delivery MUST NOT celebrate a four or six
  if (fact.wicket && /\b(six!|four!|boundary|maximum)\b/i.test(lower)) {
    return true;
  }

  // Dot ball (0 total runs, no wicket, no extra) MUST NOT claim runs/boundary
  if (fact.totalRuns === 0 && !fact.wicket && !fact.extraType) {
    if (/\b(six|four|boundary|single|double|triple|wide|no[- ]ball)\b/i.test(lower)) {
      return true;
    }
  }

  // Four MUST NOT claim six
  if (fact.batterRuns === 4 && /\b(six|maximum)\b/i.test(lower)) {
    return true;
  }

  // Six MUST NOT claim dot ball or single
  if (fact.batterRuns === 6 && /\b(dot ball|no run|single)\b/i.test(lower)) {
    return true;
  }

  // Wide MUST NOT claim wicket or six
  if (fact.extraType === 'wide' && /\b(wicket|dismissed|six|four)\b/i.test(lower)) {
    return true;
  }

  return false;
}

/**
 * Validates structured batch response strictly by sequence ID (never array position).
 * Returns `{ accepted: Map<seq, string>, rejectedSeqs: number[], missingSeqs: number[], dupes: number, unknown: number }`.
 */
export function validateCommentaryBatch(rawText, expectedFacts) {
  const expectedBySeq = new Map(expectedFacts.map((f) => [f.seq, f]));

  let parsed;
  try {
    const cleaned = String(rawText || '')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      accepted: new Map(),
      rejectedSeqs: expectedFacts.map((f) => f.seq),
      missingSeqs: expectedFacts.map((f) => f.seq),
      dupes: 0,
      unknown: 0,
      errorCode: 'INVALID_JSON',
    };
  }

  const schemaCheck = batchResponseSchema.safeParse(parsed);
  if (!schemaCheck.success) {
    return {
      accepted: new Map(),
      rejectedSeqs: expectedFacts.map((f) => f.seq),
      missingSeqs: expectedFacts.map((f) => f.seq),
      dupes: 0,
      unknown: 0,
      errorCode: 'INVALID_SCHEMA',
    };
  }

  const accepted = new Map();
  const seen = new Set();
  const rejectedSeqs = [];
  let dupes = 0;
  let unknown = 0;

  for (const item of schemaCheck.data.commentaries) {
    const fact = expectedBySeq.get(item.seq);
    if (!fact) {
      unknown += 1;
      continue;
    }
    if (seen.has(item.seq)) {
      dupes += 1;
      continue;
    }
    seen.add(item.seq);

    if (hasFactualContradiction(item.commentary, fact)) {
      rejectedSeqs.push(item.seq);
      continue;
    }

    accepted.set(item.seq, item.commentary.trim());
  }

  const missingSeqs = [];
  for (const seq of expectedBySeq.keys()) {
    if (!seen.has(seq)) missingSeqs.push(seq);
  }

  return { accepted, rejectedSeqs, missingSeqs, dupes, unknown, errorCode: null };
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;
const MAX_PROVIDER_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Computes capped exponential backoff with +/- 20% jitter.
 * - Without a provider hint: caps at 5 minutes (`MAX_BACKOFF_MS`).
 * - With a provider-specified `retryAfterSeconds`: honors longer delays up to
 *   24 hours (`MAX_PROVIDER_RETRY_AFTER_MS`) so daily quota reset windows
 *   are respected without wasting interactive quota.
 */
function getRetryDelayMs(attempts, retryAfterSeconds = null) {
  const safeAttempts = Math.max(0, Math.min(attempts, 6));
  const base = Math.min(MAX_BACKOFF_MS, 4000 * 2 ** safeAttempts);
  const jitter = base * 0.2 * (Math.random() * 2 - 1);
  const expMs = Math.max(2000, Math.round(base + jitter));

  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    const providerMs = Math.min(MAX_PROVIDER_RETRY_AFTER_MS, Math.round(retryAfterSeconds * 1000));
    return Math.max(providerMs, expMs);
  }
  return expMs;
}

/**
 * Computes rate-limit cooldown for background commentary worker.
 * Scales exponentially on consecutive 429s (15s -> 30s -> 60s -> 120s -> 240s -> 300s)
 * and honors longer provider-specified `retryAfterSeconds` up to 24 hours.
 */
function getRateLimitCooldownMs(consecutiveRateLimits, retryAfterSeconds = null) {
  const step = Math.max(0, Math.min((consecutiveRateLimits || 1) - 1, 5));
  const expCooldownMs = Math.min(MAX_BACKOFF_MS, 15000 * 2 ** step);
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    const providerMs = Math.min(MAX_PROVIDER_RETRY_AFTER_MS, Math.round(retryAfterSeconds * 1000));
    return Math.max(providerMs, expCooldownMs);
  }
  return expCooldownMs;
}

/**
 * Durable, non-blocking asynchronous background worker that reads pending
 * `Ball` records from MongoDB, enriches them in quota-aware batches via Groq,
 * persists valid AI commentary without altering scoring facts, and broadcasts
 * `{ type: "commentary", matchId, seq, commentary, commentarySource: "ai" }`.
 *
 * Strictly yields whenever interactive chat/Q&A is active, cooling down, or
 * live Groq quota headers reach the reserved interactive headroom. Unenriched
 * deliveries remain honestly labeled as factual fallback commentary.
 *
 * Strictly decoupled from `simulateOneDelivery()`, `withMatchLock()`, and ball replay.
 */
export class CommentaryWorker {
  constructor({
    matchId = DEMO_MATCH_ID,
    batchSize = null,
    maxWaitMs = null,
    maxRpm = null,
    maxRpd = null,
    maxRetries = null,
    timeoutMs = null,
    workerConcurrency = 1,
    pollIntervalMs = 2000,
    minSeq = null,
  } = {}) {
    const env = getEnv();
    this.matchId = matchId;
    this.batchSize = batchSize ?? env.AI_COMMENTARY_BATCH_SIZE;
    this.maxWaitMs = maxWaitMs ?? env.AI_COMMENTARY_MAX_WAIT_MS;
    this.maxRpm = maxRpm ?? env.AI_COMMENTARY_MAX_RPM;
    this.maxRpd = maxRpd ?? env.AI_COMMENTARY_MAX_RPD;
    this.maxRetries = maxRetries ?? env.AI_COMMENTARY_MAX_RETRIES;
    this.timeoutMs = timeoutMs ?? env.AI_COMMENTARY_TIMEOUT_MS;
    this.workerConcurrency = Math.max(1, Math.min(2, workerConcurrency));
    this.pollIntervalMs = pollIntervalMs;
    this.minSeq = minSeq; // Fixed persisted activation seq (`Match.commentaryActivationSeq`)

    this.running = false;
    this.timerId = null;
    this.activeBatches = new Set();
    this.cooldownUntil = 0;
    this.consecutiveRateLimits = 0;
    this.requestTimestamps = [];
    this.dailyWindowStartMs = 0;
    this.dailyRequestCount = 0;
    // Fair interleaved scheduling alternates oldest backlog recovery (FIFO) with
    // latest live-head deliveries so recent viewers still receive fresh AI lines
    // without starving or abandoning older pending work.
    this.preferNewestNext = false;
    this.lastBatchDirection = null;

    // Observable runtime telemetry
    this.metrics = {
      providerRequests: 0,
      completedBalls: 0,
      failedBalls: 0,
      promptTokens: 0,
      outputTokens: 0,
      totalEnrichmentLatencyMs: 0,
      maxEnrichmentLatencyMs: 0,
      staleClaimConflicts: 0,
      lastErrorCode: null,
      lastRunAt: null,
    };
  }

  /**
   * Restores persisted Groq cooldown and rolling 24h background usage counter
   * from `Match` so restarts/sleep cycles never reset `AI_COMMENTARY_MAX_RPD`.
   * Stale cooldowns from removed legacy providers (e.g., Gemini) are ignored and cleared.
   */
  async hydrateCooldownFromMatch() {
    const doc = await Match.findOne({ matchId: this.matchId })
      .select('commentaryCooldownUntil commentaryCooldownProvider commentaryDailyUsage')
      .lean();

    const nowMs = Date.now();
    if (doc?.commentaryCooldownUntil) {
      const ts = new Date(doc.commentaryCooldownUntil).getTime();
      if (doc.commentaryCooldownProvider === GROQ_PROVIDER && Number.isFinite(ts) && ts > nowMs) {
        this.cooldownUntil = Math.max(this.cooldownUntil, ts);
        syncRateLimitUntil(ts);
      } else {
        // Clear expired cooldown or stale legacy-provider cooldown (e.g. old Gemini 429)
        await Match.updateOne(
          { matchId: this.matchId },
          { $set: { commentaryCooldownUntil: null, commentaryCooldownProvider: null } }
        ).catch(() => {});
      }
    }

    const usage = doc?.commentaryDailyUsage;
    if (usage?.windowStart && Number.isFinite(usage.count)) {
      const startMs = new Date(usage.windowStart).getTime();
      if (Number.isFinite(startMs) && nowMs - startMs < 24 * 60 * 60 * 1000) {
        this.dailyWindowStartMs = startMs;
        this.dailyRequestCount = usage.count;
      } else {
        this.dailyWindowStartMs = 0;
        this.dailyRequestCount = 0;
      }
    }

    return this.cooldownUntil > nowMs ? new Date(this.cooldownUntil).toISOString() : null;
  }

  _getActiveDailyCount(nowMs) {
    if (!this.dailyWindowStartMs || nowMs - this.dailyWindowStartMs >= DAY_MS) {
      return 0;
    }
    return this.dailyRequestCount;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._schedule(this.pollIntervalMs);
  }

  async stop() {
    this.running = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.activeBatches.size > 0) {
      await Promise.allSettled([...this.activeBatches]);
    }
  }

  _schedule(delayMs) {
    if (!this.running) return;
    this.timerId = setTimeout(() => {
      this._tick();
    }, delayMs);
    this.timerId.unref?.();
  }

  _hasBudget(now) {
    return this._getSkipReason(now) === null;
  }

  _getSkipReason(now) {
    if (now < this.cooldownUntil) return 'budget_or_cooldown';
    const quotaReason = getBackgroundQuotaSkipReason(now);
    if (quotaReason) return quotaReason;
    if (this._getActiveDailyCount(now) >= this.maxRpd) return 'daily_budget_exhausted';
    const cutoff = now - 60000;
    this.requestTimestamps = this.requestTimestamps.filter((ts) => ts > cutoff);
    if (this.requestTimestamps.length >= this.maxRpm) return 'budget_or_cooldown';
    return null;
  }

  async _tick() {
    if (!this.running) return;

    // Sequential quota-aware pacing (default concurrency=1) so background
    // enrichment stays strictly inside reserved budget.
    while (
      this.running &&
      this.activeBatches.size < this.workerConcurrency &&
      this._hasBudget(Date.now())
    ) {
      let launched = false;
      const batchPromise = this.processOneBatch().catch((err) => {
        console.error(`[commentary] Worker tick error:`, err.message);
        return { processed: 0 };
      });
      this.activeBatches.add(batchPromise);
      batchPromise.finally(() => {
        this.activeBatches.delete(batchPromise);
      });

      // Avoid hot-looping when queue is empty or still filling batch
      const peek = await Promise.race([
        batchPromise,
        new Promise((resolve) => setTimeout(() => resolve({ stillRunning: true }), 120)),
      ]);
      if (peek?.stillRunning) {
        launched = true;
      } else if (peek?.skippedReason) {
        break;
      }
      if (!launched) break;
    }

    this._schedule(this.pollIntervalMs);
  }

  /**
   * Atomically claims and enriches one batch of eligible persisted balls using
   * a unique `claimToken` lease fence so stale/outdated workers can NEVER
   * overwrite newer claims or completed commentary.
   */
  async processOneBatch({
    forceFlush = false,
    claimTokenOverride = null,
    afterClaimHook = null,
    direction = null,
  } = {}) {
    const now = new Date();
    const nowMs = now.getTime();
    const skipReason = this._getSkipReason(nowMs);
    if (skipReason) {
      return { processed: 0, skippedReason: skipReason };
    }

    const leaseExpiry = new Date(nowMs - CLAIM_LEASE_MS);
    const eligibleFilter = {
      matchId: this.matchId,
      ...(this.minSeq ? { seq: { $gte: this.minSeq } } : {}),
      $or: [
        { commentaryStatus: 'pending' },
        {
          commentaryStatus: 'retryable_failed',
          $or: [
            { commentaryNextAttemptAt: null },
            { commentaryNextAttemptAt: { $lte: now } },
          ],
        },
        {
          commentaryStatus: 'processing',
          commentaryClaimedAt: { $lte: leaseExpiry },
        },
      ],
    };

    const batchDirection = direction || (this.preferNewestNext ? 'newest' : 'oldest');
    const sortSpec = batchDirection === 'newest' ? { seq: -1 } : { seq: 1 };
    const rawCandidates = await Ball.find(eligibleFilter)
      .sort(sortSpec)
      .limit(this.batchSize)
      .lean();
    const candidates = batchDirection === 'newest' ? rawCandidates.reverse() : rawCandidates;

    if (candidates.length === 0) {
      return { processed: 0, skippedReason: 'empty' };
    }

    // Advance alternation ONLY once eligible work exists
    if (!direction) {
      this.preferNewestNext = !this.preferNewestNext;
    }
    this.lastBatchDirection = batchDirection;

    // Wait briefly until batch fills OR oldest candidate exceeds `maxWaitMs`
    if (!forceFlush && candidates.length < this.batchSize) {
      const oldestAgeMs = nowMs - new Date(candidates[0].timestamp).getTime();
      if (oldestAgeMs < this.maxWaitMs) {
        return { processed: 0, skippedReason: 'filling_batch' };
      }
    }

    // Atomically claim EACH candidate strictly with a unique `claimToken` fence
    const claimToken = claimTokenOverride || crypto.randomUUID();
    const claimed = [];
    for (const cand of candidates) {
      const locked = await Ball.findOneAndUpdate(
        {
          matchId: this.matchId,
          seq: cand.seq,
          $or: [
            { commentaryStatus: 'pending' },
            {
              commentaryStatus: 'retryable_failed',
              $or: [
                { commentaryNextAttemptAt: null },
                { commentaryNextAttemptAt: { $lte: now } },
              ],
            },
            {
              commentaryStatus: 'processing',
              commentaryClaimedAt: { $lte: leaseExpiry },
            },
          ],
        },
        {
          $set: {
            commentaryStatus: 'processing',
            commentaryClaimedAt: now,
            commentaryClaimToken: claimToken,
          },
          $inc: { commentaryAttempts: 1 },
        },
        { new: true }
      ).lean();

      if (locked) claimed.push(locked);
    }

    if (claimed.length === 0) {
      return { processed: 0, skippedReason: 'claim_lost' };
    }

    if (typeof afterClaimHook === 'function') {
      await afterClaimHook({ claimToken, claimedSeqs: claimed.map((b) => b.seq) });
    }

    const facts = claimed.map(toCompactBallFact);
    // Atomically reserve a slot in the shared rolling 24h background quota BEFORE calling Groq
    const reservation = await tryReserveBackgroundDailyQuota(this.matchId, this.maxRpd, nowMs);
    if (!reservation.allowed) {
      // Release claimed balls cleanly without burning attempts
      for (const ball of claimed) {
        await Ball.updateOne(
          {
            matchId: this.matchId,
            seq: ball.seq,
            commentaryStatus: 'processing',
            commentaryClaimToken: claimToken,
          },
          {
            $set: {
              commentaryStatus: ball.commentaryErrorCode ? 'retryable_failed' : 'pending',
              commentaryClaimedAt: null,
              commentaryClaimToken: null,
            },
            $inc: { commentaryAttempts: -1 },
          }
        ).catch(() => {});
      }
      return { processed: 0, skippedReason: 'daily_budget_exhausted' };
    }

    this.dailyWindowStartMs = reservation.windowStartMs;
    this.dailyRequestCount = reservation.count;
    this.requestTimestamps.push(nowMs);
    this.metrics.providerRequests += 1;
    this.metrics.lastRunAt = now.toISOString();

    const callStart = Date.now();
    let result;
    try {
      result = await generateStructuredJSON({
        channel: 'commentary',
        systemPrompt: COMMENTARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(facts),
        responseSchema: COMMENTARY_RESPONSE_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: Math.min(2048, facts.length * 100 + 250),
        timeoutMs: this.timeoutMs,
      });
    } catch (err) {
      const isAuthError = err?.providerStatus === 401 || err?.providerStatus === 403;
      const isRateLimit = err?.providerStatus === 429 || err?.code === 'AI_RATE_LIMITED';
      const code = err?.code || `PROVIDER_${err?.providerStatus || 'ERROR'}`;
      this.metrics.lastErrorCode = code;

      let rateLimitWaitMs = null;
      if (isRateLimit) {
        this.consecutiveRateLimits += 1;
        rateLimitWaitMs = getRateLimitCooldownMs(
          this.consecutiveRateLimits,
          err.retryAfterSeconds
        );
        const untilMs = Math.max(this.cooldownUntil, Date.now() + rateLimitWaitMs);
        this.cooldownUntil = untilMs;
        // Persist Groq cooldown + provider tag so Render restarts honor the full window
        await Match.updateOne(
          { matchId: this.matchId },
          {
            $set: {
              commentaryCooldownUntil: new Date(untilMs),
              commentaryCooldownProvider: GROQ_PROVIDER,
            },
          }
        ).catch(() => {});
      }

      for (const ball of claimed) {
        const nextAttempts = ball.commentaryAttempts || 1;
        // Quota/rate-limit (429) responses are transient and MUST remain
        // retryable instead of silently abandoning eligible commentary.
        const exhausted = isAuthError || (!isRateLimit && nextAttempts >= this.maxRetries);
        const retryWaitMs = isRateLimit
          ? rateLimitWaitMs
          : getRetryDelayMs(nextAttempts, err.retryAfterSeconds);
        // Fence strictly by `claimToken` so outdated worker never overwrites a newer claim!
        const r = await Ball.updateOne(
          {
            matchId: this.matchId,
            seq: ball.seq,
            commentaryStatus: 'processing',
            commentaryClaimToken: claimToken,
          },
          {
            $set: {
              commentaryStatus: exhausted ? 'permanently_failed' : 'retryable_failed',
              commentaryErrorCode: code,
              commentaryNextAttemptAt: exhausted
                ? null
                : new Date(Date.now() + retryWaitMs),
              commentaryClaimedAt: null,
              commentaryClaimToken: null,
            },
          }
        );
        if (r.modifiedCount === 0) {
          this.metrics.staleClaimConflicts += 1;
        } else if (exhausted) {
          this.metrics.failedBalls += 1;
        }
      }

      return {
        processed: 0,
        errorCode: code,
        failedCount: claimed.length,
        retryAfterMs: rateLimitWaitMs,
      };
    }

    if (this.consecutiveRateLimits > 0 || this.cooldownUntil > 0) {
      this.cooldownUntil = 0;
      clearRateLimit();
      await Match.updateOne(
        { matchId: this.matchId },
        { $set: { commentaryCooldownUntil: null, commentaryCooldownProvider: null } }
      ).catch(() => {});
    }
    this.consecutiveRateLimits = 0;

    const callLatencyMs = Date.now() - callStart;
    this.metrics.promptTokens += result.usage?.promptTokens || 0;
    this.metrics.outputTokens += result.usage?.outputTokens || 0;
    if (callLatencyMs > this.metrics.maxEnrichmentLatencyMs) {
      this.metrics.maxEnrichmentLatencyMs = callLatencyMs;
    }

    const validated = validateCommentaryBatch(result.rawText, facts);
    const enrichedAt = new Date();
    let updatedCount = 0;

    for (const ball of claimed) {
      const line = validated.accepted.get(ball.seq);
      if (line) {
        // Persist strictly when `commentaryClaimToken` still matches — prevents
        // an outdated worker from overwriting a newer claim or completed result!
        const res = await Ball.updateOne(
          {
            matchId: this.matchId,
            seq: ball.seq,
            commentaryStatus: 'processing',
            commentaryClaimToken: claimToken,
          },
          {
            $set: {
              aiCommentary: line,
              commentary: line,
              factualCommentary: ball.factualCommentary || ball.commentary,
              commentaryStatus: 'completed',
              commentarySource: 'ai',
              commentaryProvider: result.provider,
              commentaryModel: result.model,
              commentaryGeneratedAt: enrichedAt,
              commentaryErrorCode: null,
              commentaryNextAttemptAt: null,
              commentaryClaimedAt: null,
              commentaryClaimToken: null,
            },
          }
        );

        if (res.modifiedCount > 0) {
          updatedCount += 1;
          this.metrics.completedBalls += 1;
          this.metrics.totalEnrichmentLatencyMs += callLatencyMs;

          // Broadcast strictly AFTER persistence — NEVER increments Ball.seq!
          matchEventBus.publishRealtime(this.matchId, {
            type: 'commentary',
            matchId: this.matchId,
            seq: ball.seq,
            commentary: line,
            commentarySource: 'ai',
            commentaryStatus: 'completed',
            commentaryGeneratedAt: enrichedAt.toISOString(),
          });
        } else {
          this.metrics.staleClaimConflicts += 1;
        }
      } else {
        const nextAttempts = ball.commentaryAttempts || 1;
        const exhausted = nextAttempts >= this.maxRetries;
        const errCode = validated.errorCode || 'VALIDATION_REJECTED';
        this.metrics.lastErrorCode = errCode;
        const r = await Ball.updateOne(
          {
            matchId: this.matchId,
            seq: ball.seq,
            commentaryStatus: 'processing',
            commentaryClaimToken: claimToken,
          },
          {
            $set: {
              commentaryStatus: exhausted ? 'permanently_failed' : 'retryable_failed',
              commentaryErrorCode: errCode,
              commentaryNextAttemptAt: exhausted
                ? null
                : new Date(Date.now() + getRetryDelayMs(nextAttempts)),
              commentaryClaimedAt: null,
              commentaryClaimToken: null,
            },
          }
        );
        if (r.modifiedCount === 0) {
          this.metrics.staleClaimConflicts += 1;
        } else if (exhausted) {
          this.metrics.failedBalls += 1;
        }
      }
    }

    return {
      processed: updatedCount,
      missing: validated.missingSeqs.length,
      rejected: validated.rejectedSeqs.length,
      dupes: validated.dupes,
      unknown: validated.unknown,
      latencyMs: callLatencyMs,
      usage: result.usage,
    };
  }

  async getDiagnostics() {
    const scope = { matchId: this.matchId, ...(this.minSeq ? { seq: { $gte: this.minSeq } } : {}) };
    const [counts, oldestPending] = await Promise.all([
      Ball.aggregate([
        { $match: scope },
        { $group: { _id: '$commentaryStatus', count: { $sum: 1 } } },
      ]),
      Ball.findOne({ ...scope, commentaryStatus: { $in: ['pending', 'retryable_failed', 'processing'] } })
        .sort({ seq: 1 })
        .select('timestamp seq')
        .lean(),
    ]);

    const byStatus = Object.fromEntries(counts.map((c) => [c._id, c.count]));
    const completed = byStatus.completed || 0;
    const pending = (byStatus.pending || 0) + (byStatus.processing || 0) + (byStatus.retryable_failed || 0);
    const failed = (byStatus.permanently_failed || 0) + (byStatus.failed || 0);
    const total = completed + pending + failed;

    return {
      matchId: this.matchId,
      enabled: this.running,
      activationSeq: this.minSeq,
      workerConcurrency: this.workerConcurrency,
      timeoutMs: this.timeoutMs,
      batchSize: this.batchSize,
      maxWaitMs: this.maxWaitMs,
      maxRpm: this.maxRpm,
      maxRpd: this.maxRpd,
      dailyRequestsUsed: this._getActiveDailyCount(Date.now()),
      dailyWindowResetAt:
        this.dailyWindowStartMs && this._getActiveDailyCount(Date.now()) > 0
          ? new Date(this.dailyWindowStartMs + 24 * 60 * 60 * 1000).toISOString()
          : null,
      schedulingMode: 'interleaved',
      lastBatchDirection: this.lastBatchDirection,
      interactiveReserveRpd: getEnv().AI_INTERACTIVE_RESERVE_RPD,
      interactiveReserveTpm: getEnv().AI_INTERACTIVE_RESERVE_TPM,
      quotaSnapshot: getQuotaSnapshot(),
      cooldownUntil: this.cooldownUntil > Date.now() ? new Date(this.cooldownUntil).toISOString() : null,
      totalEligibleBalls: total,
      aiCompletedBalls: completed,
      pendingBalls: pending,
      failedBalls: failed,
      coveragePercent: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
      oldestPendingSeq: oldestPending?.seq ?? null,
      oldestPendingAgeMs: oldestPending
        ? Math.max(0, Date.now() - new Date(oldestPending.timestamp).getTime())
        : 0,
      avgEnrichmentLatencyMs:
        this.metrics.completedBalls > 0
          ? Math.round(this.metrics.totalEnrichmentLatencyMs / this.metrics.completedBalls)
          : 0,
      maxEnrichmentLatencyMs: this.metrics.maxEnrichmentLatencyMs,
      workerMetrics: { ...this.metrics },
    };
  }
}
