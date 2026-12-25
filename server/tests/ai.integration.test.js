import http from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateStructuredJSON,
  getActiveAIConfig,
  getCommentaryYieldReason,
  resetAIPriorityStateForTests,
  resetAIProviderOverride,
  setAIProviderOverride,
  toStandardJsonSchema,
} from '../src/ai/aiProvider.js';
import {
  HONEST_REFUSAL,
  hasUnsupportedNumericalClaim,
} from '../src/ai/askMatchService.js';
import {
  CommentaryWorker,
  ensureCommentaryActivationSeq,
  hasFactualContradiction,
  validateCommentaryBatch,
} from '../src/ai/commentaryService.js';
import { generateInningsSummary } from '../src/ai/inningsSummaryService.js';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { resetEnvCache } from '../src/config/env.js';
import { registerCommentaryWorker } from '../src/controllers/ai.controller.js';
import { buildOutcome } from '../src/cricket/deliveryGenerator.js';
import { Ball } from '../src/models/Ball.js';
import { InningsSummary } from '../src/models/InningsSummary.js';
import { Match } from '../src/models/Match.js';
import { User } from '../src/models/User.js';
import { attachWebSocketServer } from '../src/realtime/websocketHub.js';
import { ensureDemoMatch } from '../src/services/match.service.js';
import {
  resetTransactionSupportCache,
  simulateOneDelivery,
} from '../src/services/simulator.service.js';
import { AppError } from '../src/utils/errors.js';

let replSet;
let server;
let wsHub;
let port;
let app;

function connectWs(since = 0) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
  const messages = [];
  let onReady;
  const ready = new Promise((resolve, reject) => {
    onReady = resolve;
    ws.on('error', reject);
  });
  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8'));
    messages.push(parsed);
    if (parsed.type === 'replay_complete') onReady();
  });
  return { ws, messages, ready };
}

const waitForMsg = async (messages, predicate, timeoutMs = 4000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = messages.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for WebSocket message.');
};

async function createUserToken(email, role = 'fan') {
  const signup = await request(app).post('/api/auth/signup').send({
    email,
    name: role === 'admin' ? 'Admin User' : 'Fan User',
    password: 'StrongPassword123!',
  });
  if (role === 'admin') {
    await User.updateOne({ email }, { $set: { role: 'admin' } });
    const login = await request(app).post('/api/auth/login').send({
      email,
      password: 'StrongPassword123!',
    });
    return login.body.token;
  }
  return signup.body.token;
}

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = replSet.getUri();
  process.env.JWT_SECRET = 'test-jwt-secret-milestone-6-at-least-32-chars!!';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.SIMULATOR_ENABLED = 'false';
  process.env.AI_PROVIDER = 'gemini';
  process.env.AI_MODEL = 'gemini-3.5-flash-lite';
  delete process.env.AI_INTERACTIVE_PROVIDER;
  delete process.env.AI_INTERACTIVE_API_KEY;
  delete process.env.AI_INTERACTIVE_MODEL;
  delete process.env.AI_COMMENTARY_PROVIDER;
  delete process.env.AI_COMMENTARY_API_KEY;
  delete process.env.AI_COMMENTARY_MODEL;
  resetEnvCache();
  resetTransactionSupportCache();

  await connectDB(process.env.MONGODB_URI);
  await Promise.all([
    User.syncIndexes(),
    Match.syncIndexes(),
    Ball.syncIndexes(),
    InningsSummary.syncIndexes(),
  ]);

  app = createApp();
  server = http.createServer(app);
  wsHub = attachWebSocketServer(server, {
    allowedOrigins: ['http://localhost:5173'],
    heartbeatIntervalMs: 30000,
  });
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
}, 60000);

afterAll(async () => {
  resetAIProviderOverride();
  await wsHub?.close();
  await new Promise((resolve) => server?.close(resolve));
  await disconnectDB();
  await replSet?.stop();
});

beforeEach(async () => {
  resetAIProviderOverride();
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    InningsSummary.deleteMany({}),
    User.deleteMany({}),
  ]);
  await ensureDemoMatch('demo');
});

describe('Commentary validator & contradiction checks (unit)', () => {
  it('maps strictly by seq, rejects duplicates/unknowns/missing, and catches factual contradictions', () => {
    const facts = [
      { seq: 1, wicket: false, totalRuns: 0, batterRuns: 0, extraType: null },
      { seq: 2, wicket: false, totalRuns: 6, batterRuns: 6, extraType: null },
    ];

    expect(hasFactualContradiction('A massive six off Verma!', facts[0])).toBe(true);
    expect(hasFactualContradiction('Rao is dismissed caught!', facts[0])).toBe(true);
    expect(hasFactualContradiction('<b>Dot ball</b>', facts[0])).toBe(true);
    expect(hasFactualContradiction('Dot ball. Score unchanged.', facts[0])).toBe(false);
    expect(hasFactualContradiction('SIX! Adds six runs to the total.', facts[1])).toBe(false);

    const validated = validateCommentaryBatch(
      JSON.stringify({
        commentaries: [
          { seq: 2, commentary: 'SIX! Adds six runs to the total.' },
          { seq: 2, commentary: 'Duplicate seq 2.' },
          { seq: 99, commentary: 'Unknown ball seq.' },
        ],
      }),
      facts
    );
    expect(validated.accepted.size).toBe(1);
    expect(validated.accepted.get(2)).toBe('SIX! Adds six runs to the total.');
    expect(validated.dupes).toBe(1);
    expect(validated.unknown).toBe(1);
    expect(validated.missingSeqs).toEqual([1]);
  });
});

describe('Durable async CommentaryWorker (mocked LLM)', () => {
  it('enriches persisted balls post-commit, preserves immutable stats, broadcasts WS without changing Ball.seq', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });

    const client = connectWs(2);
    await client.ready;

    setAIProviderOverride(async ({ userPrompt }) => {
      const facts = JSON.parse(userPrompt);
      return {
        commentaries: facts.map((f) => ({
          seq: f.seq,
          commentary: f.batterRuns === 4
            ? `FOUR! ${f.batter} adds four runs off ${f.bowler}.`
            : `Dot ball from ${f.bowler} to ${f.batter}.`,
        })),
      };
    });

    const worker = new CommentaryWorker({ matchId: 'demo', batchSize: 2, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });
    registerCommentaryWorker(worker);

    const res = await worker.processOneBatch({ forceFlush: true });
    expect(res.processed).toBe(2);

    const commMsg = await waitForMsg(client.messages, (m) => m.type === 'commentary' && m.seq === 1);
    expect(commMsg.commentarySource).toBe('ai');
    expect(commMsg.commentary).toContain('FOUR!');

    // Verify immutable scoring facts untouched & Ball.seq still 2
    const ball1 = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball1.resultingScore).toBe(4);
    expect(ball1.commentaryStatus).toBe('completed');
    expect(ball1.commentarySource).toBe('ai');
    const match = await Match.findOne({ matchId: 'demo' }).lean();
    expect(match.lastSeq).toBe(2);

    // Admin diagnostics endpoint works; fan rejected (403); unauth rejected (401)
    expect((await request(app).get('/api/matches/demo/commentary/diagnostics')).status).toBe(401);
    const fanToken = await createUserToken('fdiag@example.com', 'fan');
    expect((await request(app).get('/api/matches/demo/commentary/diagnostics').set('Authorization', `Bearer ${fanToken}`)).status).toBe(403);
    const adminToken = await createUserToken('adiag@example.com', 'admin');
    const diag = await request(app).get('/api/matches/demo/commentary/diagnostics').set('Authorization', `Bearer ${adminToken}`);
    expect(diag.status).toBe(200);
    expect(diag.body.coveragePercent).toBe(100);

    client.ws.close();
  });

  it('retries failed batches cleanly, handles 429 cooldown, recovers expired processing leases, and never blocks simulator', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });

    // 1. Simulate crashed worker leaving stale `processing` lease
    await Ball.updateOne(
      { matchId: 'demo', seq: 1 },
      { $set: { commentaryStatus: 'processing', commentaryClaimedAt: new Date(Date.now() - 120000) } }
    );

    // 2. Hit 429 -> marks retryable_failed and pauses cooldown
    setAIProviderOverride(async () => {
      const err = new AppError('Rate limited', 503, 'AI_RATE_LIMITED');
      err.providerStatus = 429;
      err.retryAfterSeconds = 30;
      throw err;
    });

    const worker = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 3 });
    const failed = await worker.processOneBatch({ forceFlush: true });
    expect(failed.processed).toBe(0);
    expect(failed.errorCode).toBe('AI_RATE_LIMITED');

    const b1 = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(b1.commentaryStatus).toBe('retryable_failed');
    expect(b1.commentaryAttempts).toBe(1);

    // Cooldown skips immediate retry storm
    const cooled = await worker.processOneBatch({ forceFlush: true });
    expect(cooled.skippedReason).toBe('budget_or_cooldown');

    // 3. Slow AI commentary does NOT block `simulateOneDelivery()`
    setAIProviderOverride(async () => {
      await new Promise((r) => setTimeout(r, 300));
      return { commentaries: [{ seq: 1, commentary: 'Single taken.' }] };
    });
    const t0 = Date.now();
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    expect(Date.now() - t0).toBeLessThan(250);
  });

  it('persists one-time commentaryActivationSeq and recovers pending balls older than latest 5 across restarts', async () => {
    // Seed 8 pre-activation balls
    for (let i = 0; i < 8; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    }

    // First startup initializes boundary at max(1, 8 - 5) = 3
    const firstBoundary = await ensureCommentaryActivationSeq('demo');
    expect(firstBoundary).toBe(3);

    // Simulate 10 more balls arriving while worker was offline (lastSeq = 18)
    for (let i = 0; i < 10; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    }

    // Second startup MUST preserve original boundary (3), NOT move to 13!
    const restartedBoundary = await ensureCommentaryActivationSeq('demo');
    expect(restartedBoundary).toBe(3);

    setAIProviderOverride(async ({ userPrompt }) => {
      const facts = JSON.parse(userPrompt);
      return {
        commentaries: facts.map((f) => ({
          seq: f.seq,
          commentary: f.totalRuns === 0
            ? `Dot ball on seq ${f.seq}.`
            : `Single scored on seq ${f.seq}.`,
        })),
      };
    });

    // Restarted worker picks up seq 3 (15 balls behind lastSeq!) first (FIFO)
    const worker = new CommentaryWorker({
      matchId: 'demo',
      batchSize: 5,
      maxWaitMs: 0,
      maxRpm: 20,
      maxRetries: 2,
      minSeq: restartedBoundary,
    });
    const res = await worker.processOneBatch({ forceFlush: true });
    expect(res.processed).toBe(5);

    // Pre-activation balls 1 and 2 remain deliberately excluded (pending)
    expect((await Ball.findOne({ matchId: 'demo', seq: 1 }).lean()).commentaryStatus).toBe('pending');
    expect((await Ball.findOne({ matchId: 'demo', seq: 2 }).lean()).commentaryStatus).toBe('pending');
    // Post-activation old balls 3..7 (all older than latest 5: 14..18!) were recovered!
    for (let seq = 3; seq <= 7; seq++) {
      expect((await Ball.findOne({ matchId: 'demo', seq }).lean()).commentaryStatus).toBe('completed');
    }
  });

  it('fences stale processing leases via claimToken so outdated workers cannot overwrite newer claims', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });

    const workerA = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });
    const workerB = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });

    // Dynamic override inspects call order: Worker B completes first, Worker A returns later
    let callCount = 0;
    setAIProviderOverride(async () => {
      callCount += 1;
      if (callCount === 1) {
        return { commentaries: [{ seq: 1, commentary: 'Worker B verified line.' }] };
      }
      return { commentaries: [{ seq: 1, commentary: 'Worker A stale overwrite.' }] };
    });

    const resultA = await workerA.processOneBatch({
      forceFlush: true,
      claimTokenOverride: 'tok-a',
      afterClaimHook: async () => {
        // Simulate Worker A stalling past lease expiry while Worker B reclaims & finishes
        await Ball.updateOne(
          { matchId: 'demo', seq: 1 },
          { $set: { commentaryClaimedAt: new Date(Date.now() - 120000) } }
        );
        const resultB = await workerB.processOneBatch({
          forceFlush: true,
          claimTokenOverride: 'tok-b',
        });
        expect(resultB.processed).toBe(1);
      },
    });

    expect(resultA.processed).toBe(0);
    expect(workerA.metrics.staleClaimConflicts).toBe(1);

    const ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('completed');
    expect(ball.aiCommentary).toBe('Worker B verified line.');
    expect(ball.commentaryClaimToken).toBeNull();
  });

  it('defaults to concurrency=1 and yields to active interactive calls and shared 429 cooldown without dropping pending balls', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });

    const worker = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });
    expect(worker.workerConcurrency).toBe(1);

    // Hold an interactive call open and verify commentary yields cleanly
    let releaseInteractive;
    const gate = new Promise((resolve) => { releaseInteractive = resolve; });
    setAIProviderOverride(async ({ channel }) => {
      if (channel === 'interactive') {
        await gate;
        return { allowed: true, category: 'safe', reason: 'Safe' };
      }
      return { commentaries: [{ seq: 1, commentary: 'Dot ball delivered.' }] };
    });

    const interactiveCall = generateStructuredJSON({
      channel: 'interactive',
      systemPrompt: 'sys',
      userPrompt: 'usr',
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(getCommentaryYieldReason()).toBe('interactive_active');
    const whileActive = await worker.processOneBatch({ forceFlush: true });
    expect(whileActive.processed).toBe(0);
    expect(whileActive.skippedReason).toBe('interactive_active');

    // Ball MUST remain untouched (`pending`, 0 attempts)
    let ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('pending');
    expect(ball.commentaryAttempts || 0).toBe(0);

    releaseInteractive();
    await interactiveCall;

    // Quiet window immediately after interactive completion also defers background work
    expect(getCommentaryYieldReason()).toBe('interactive_quiet_window');
    const inQuiet = await worker.processOneBatch({ forceFlush: true });
    expect(inQuiet.skippedReason).toBe('interactive_quiet_window');

    // After interactive hits 429, commentary yields to shared cooldown
    setAIProviderOverride(async () => {
      const err = new AppError('Busy', 503, 'AI_RATE_LIMITED');
      err.providerStatus = 429;
      err.retryAfterSeconds = 10;
      throw err;
    });
    await expect(
      generateStructuredJSON({ channel: 'interactive', systemPrompt: 's', userPrompt: 'u', retryDelaysMs: [] })
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_RATE_LIMITED' });
    expect(getCommentaryYieldReason()).toBe('shared_rate_limit_cooldown');

    // Once priority state clears, durable pending ball recovers cleanly
    resetAIPriorityStateForTests();
    setAIProviderOverride(async () => ({
      commentaries: [{ seq: 1, commentary: 'Dot ball delivered.' }],
    }));
    const recovered = await worker.processOneBatch({ forceFlush: true });
    expect(recovered.processed).toBe(1);
    ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('completed');
  });

  it('logs sanitized upstream Gemini error metadata without leaking API keys and differentiates 429 vs 5xx errors', async () => {
    resetAIProviderOverride();
    const prevKey = process.env.AI_API_KEY;
    const fakeKey = 'AQ.TestSecretKeyValue123456789';
    process.env.AI_API_KEY = fakeKey;
    resetEnvCache();

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: `Quota exceeded for key ${fakeKey}`,
            details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' }],
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      await expect(
        generateStructuredJSON({
          channel: 'interactive',
          systemPrompt: 'sys',
          userPrompt: 'usr',
          retryDelaysMs: [],
        })
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'AI_RATE_LIMITED',
        providerStatus: 429,
        retryAfterSeconds: 12,
        message: 'AI service is momentarily busy. Please try again in a few seconds.',
      });

      expect(warnSpy).toHaveBeenCalledTimes(1);
      const logged = warnSpy.mock.calls[0].join(' ');
      expect(logged).toContain('httpStatus=429');
      expect(logged).toContain('status=RESOURCE_EXHAUSTED');
      expect(logged).toContain('retryAfter=12s');
      expect(logged).not.toContain(fakeKey);
      expect(logged).toContain('[REDACTED]');
    } finally {
      fetchSpy.mockRestore();
      warnSpy.mockRestore();
      if (prevKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = prevKey;
      resetEnvCache();
      resetAIPriorityStateForTests();
    }
  });

  it('keeps sustained HTTP 429 commentary balls retryable (never permanently failed), scales cooldown, and honors longer retry-after delays', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });

    const worker = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });

    // 1. Consecutive 429s past maxRetries=2 MUST remain retryable_failed with escalating cooldown
    setAIProviderOverride(async () => {
      const err = new AppError('Quota exceeded', 503, 'AI_RATE_LIMITED');
      err.providerStatus = 429;
      throw err;
    });

    const first = await worker.processOneBatch({ forceFlush: true });
    expect(first.errorCode).toBe('AI_RATE_LIMITED');
    expect(first.retryAfterMs).toBe(15000);

    // Force cooldown/nextAttempt clear to simulate repeated 429s over time
    resetAIPriorityStateForTests();
    worker.cooldownUntil = 0;
    await Ball.updateOne({ matchId: 'demo', seq: 1 }, { $set: { commentaryNextAttemptAt: new Date(0) } });

    const second = await worker.processOneBatch({ forceFlush: true });
    expect(second.retryAfterMs).toBe(30000);

    // Even at attempts >= maxRetries (2), ball MUST stay retryable_failed (NOT permanently_failed!)
    let ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('retryable_failed');
    expect(ball.commentaryAttempts).toBe(2);
    expect(worker.metrics.failedBalls).toBe(0);

    // 2. Longer provider-specified retryAfterSeconds=600 (10m) MUST be honored (not clipped to 5m)
    resetAIPriorityStateForTests();
    worker.cooldownUntil = 0;
    await Ball.updateOne({ matchId: 'demo', seq: 1 }, { $set: { commentaryNextAttemptAt: new Date(0) } });

    setAIProviderOverride(async () => {
      const err = new AppError('Quota exceeded', 503, 'AI_RATE_LIMITED');
      err.providerStatus = 429;
      err.retryAfterSeconds = 600;
      throw err;
    });
    const third = await worker.processOneBatch({ forceFlush: true });
    expect(third.retryAfterMs).toBe(600000);
    ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('retryable_failed');
    expect(ball.commentaryAttempts).toBe(3);

    // 3. Once quota recovers, the ball completes cleanly and consecutiveRateLimits resets
    resetAIPriorityStateForTests();
    worker.cooldownUntil = 0;
    await Ball.updateOne({ matchId: 'demo', seq: 1 }, { $set: { commentaryNextAttemptAt: new Date(0) } });
    setAIProviderOverride(async () => ({
      commentaries: [{ seq: 1, commentary: 'FOUR! Cleanly struck for four runs.' }],
    }));
    const ok = await worker.processOneBatch({ forceFlush: true });
    expect(ok.processed).toBe(1);
    expect(worker.consecutiveRateLimits).toBe(0);
    ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball.commentaryStatus).toBe('completed');

    // 4. Non-429 auth failure (401) STILL fails permanently immediately
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    setAIProviderOverride(async () => {
      const err = new AppError('Unauthorized', 503, 'AI_UNAVAILABLE');
      err.providerStatus = 401;
      throw err;
    });
    await worker.processOneBatch({ forceFlush: true });
    const ball2 = await Ball.findOne({ matchId: 'demo', seq: 2 }).lean();
    expect(ball2.commentaryStatus).toBe('permanently_failed');
  });

  it('routes interactive to Groq and commentary to Gemini with strict schema, reasoning_effort, per-provider isolation, and persisted 69148s cooldown', async () => {
    const savedEnv = {
      AI_PROVIDER: process.env.AI_PROVIDER,
      AI_MODEL: process.env.AI_MODEL,
      AI_API_KEY: process.env.AI_API_KEY,
      AI_INTERACTIVE_PROVIDER: process.env.AI_INTERACTIVE_PROVIDER,
      AI_INTERACTIVE_MODEL: process.env.AI_INTERACTIVE_MODEL,
      AI_INTERACTIVE_API_KEY: process.env.AI_INTERACTIVE_API_KEY,
    };

    const fakeGeminiKey = 'AQ.FakeGeminiSecretKey123456';
    const fakeGroqKey = 'gsk_FakeGroqSecretKey123456789';
    process.env.AI_PROVIDER = 'gemini';
    process.env.AI_MODEL = 'gemini-3.5-flash-lite';
    process.env.AI_API_KEY = fakeGeminiKey;
    process.env.AI_INTERACTIVE_PROVIDER = 'groq';
    process.env.AI_INTERACTIVE_MODEL = 'openai/gpt-oss-20b';
    delete process.env.AI_INTERACTIVE_API_KEY;
    resetEnvCache();

    try {
      // Never leak Gemini key into Groq when Groq key is omitted
      const noGroqKey = getActiveAIConfig('interactive');
      expect(noGroqKey.provider).toBe('groq');
      expect(noGroqKey.model).toBe('openai/gpt-oss-20b');
      expect(noGroqKey.apiKey).toBe('');

      const commCfg = getActiveAIConfig('commentary');
      expect(commCfg.provider).toBe('gemini');
      expect(commCfg.model).toBe('gemini-3.5-flash-lite');
      expect(commCfg.apiKey).toBe(fakeGeminiKey);

      // Standard JSON Schema conversion for Groq strict mode
      const converted = toStandardJsonSchema({
        type: 'OBJECT',
        required: ['allowed', 'category'],
        properties: {
          allowed: { type: 'BOOLEAN' },
          category: { type: 'STRING', enum: ['safe', 'harassment'] },
        },
      });
      expect(converted).toEqual({
        type: 'object',
        required: ['allowed', 'category'],
        additionalProperties: false,
        properties: {
          allowed: { type: 'boolean' },
          category: { type: 'string', enum: ['safe', 'harassment'] },
        },
      });

      // With Groq key set, verify Groq payload shape (`json_schema`, `reasoning_effort`, `max_completion_tokens`)
      process.env.AI_INTERACTIVE_API_KEY = fakeGroqKey;
      resetEnvCache();
      resetAIProviderOverride();

      const captured = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (url, init) => {
        captured.push({ url, body: JSON.parse(init.body) });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ allowed: true, category: 'safe', reason: 'Clean cheer' }) } }],
            usage: { prompt_tokens: 80, completion_tokens: 40 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const res = await generateStructuredJSON({
        channel: 'interactive',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        maxOutputTokens: 200,
        responseSchema: {
          type: 'OBJECT',
          required: ['allowed', 'category', 'reason'],
          properties: {
            allowed: { type: 'BOOLEAN' },
            category: { type: 'STRING' },
            reason: { type: 'STRING' },
          },
        },
      });
      fetchSpy.mockRestore();

      expect(res.provider).toBe('groq');
      expect(res.model).toBe('openai/gpt-oss-20b');
      expect(captured[0].url).toBe('https://api.groq.com/openai/v1/chat/completions');
      expect(captured[0].body.reasoning_effort).toBe('low');
      expect(captured[0].body.max_completion_tokens).toBeGreaterThanOrEqual(768);
      expect(captured[0].body.response_format.type).toBe('json_schema');
      expect(captured[0].body.response_format.json_schema.strict).toBe(true);
      expect(captured[0].body.response_format.json_schema.schema.additionalProperties).toBe(false);

      // Quiet window on Groq does NOT block Gemini commentary
      expect(getCommentaryYieldReason(Date.now(), 'gemini')).toBeNull();

      // Gemini 69148s (19.2h) cooldown is honored in full and persisted across restarts
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
      setAIProviderOverride(async () => {
        const err = new AppError('Busy', 503, 'AI_RATE_LIMITED');
        err.providerStatus = 429;
        err.retryAfterSeconds = 69148;
        throw err;
      });
      const worker1 = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });
      const r1 = await worker1.processOneBatch({ forceFlush: true });
      expect(r1.retryAfterMs).toBe(69148 * 1000);

      const persistedMatch = await Match.findOne({ matchId: 'demo' }).select('commentaryCooldownUntil').lean();
      expect(persistedMatch.commentaryCooldownUntil).toBeTruthy();
      expect(new Date(persistedMatch.commentaryCooldownUntil).getTime() - Date.now()).toBeGreaterThan(69000 * 1000);

      // Restarted worker hydrates the persisted cooldown and skips probing Gemini
      const worker2 = new CommentaryWorker({ matchId: 'demo', batchSize: 1, maxWaitMs: 0, maxRpm: 10, maxRetries: 2 });
      const hydrated = await worker2.hydrateCooldownFromMatch();
      expect(hydrated).toBeTruthy();
      const skipped = await worker2.processOneBatch({ forceFlush: true });
      expect(skipped.skippedReason).toBe('budget_or_cooldown');

      // Innings summaries MUST also respect Gemini's persisted cooldown (0 provider calls)
      let summaryCalls = 0;
      setAIProviderOverride(async () => {
        summaryCalls += 1;
        return { highlights: ['h1', 'h2', 'h3'] };
      });
      const skippedSummary = await generateInningsSummary({
        matchId: 'demo',
        cycleId: 'demo-c1',
        innings: 1,
        summaryData: {
          innings: 1,
          teamId: 'mum',
          totalRuns: 100,
          wickets: 5,
          legalBalls: 120,
          extras: { total: 4 },
          battingStats: [],
          bowlingStats: [],
          overHistory: [],
        },
      });
      expect(skippedSummary.skippedReason).toBe('provider_cooldown');
      expect(summaryCalls).toBe(0);
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetEnvCache();
      resetAIProviderOverride();
    }
  });
});

describe('POST /api/matches/:id/ask — grounded Q&A & safety (mocked LLM)', () => {
  it('validates numerical claims deterministically against cited evidence facts', () => {
    expect(hasUnsupportedNumericalClaim('Mumbai are 84/3 after 10 overs.', ['Score is 84/3 in 10.0 overs.'])).toBe(false);
    expect(hasUnsupportedNumericalClaim('In the 1st innings, 0 wickets fell.', ['Score is 12/0 in 2.0 overs.'])).toBe(false);
    expect(hasUnsupportedNumericalClaim('The batter scored 150 runs.', ['Score is 84/3 in 10.0 overs.'])).toBe(true);
    expect(hasUnsupportedNumericalClaim('Bowling speed was 148 km/h.', ['Bowler took 2 wickets for 14 runs.'])).toBe(true);
  });

  it('answers grounded questions with snapshot + validated evidenceIds, rejects bad input, refuses unsupported, and fails 503 on outage', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });

    // Public contract: no auth required; validation enforced
    expect((await request(app).post('/api/matches/demo/ask').send({ question: '  ' })).status).toBe(400);
    expect((await request(app).post('/api/matches/demo/ask').send({ question: 'Hi', extra: true })).status).toBe(400);
    expect((await request(app).post('/api/matches/missing/ask').send({ question: 'Score?' })).status).toBe(404);

    // Grounded valid answer
    setAIProviderOverride(async ({ userPrompt }) => {
      expect(userPrompt).toContain('<match_evidence>');
      return {
        answerable: true,
        answer: 'Mumbai Royals are 6/0 in 0.1 overs.',
        evidenceIds: ['current_score'],
      };
    });
    const ok = await request(app).post('/api/matches/demo/ask').send({ question: 'What is the current score?' });
    expect(ok.status).toBe(200);
    expect(ok.body.answer).toContain('6/0');
    expect(ok.body.answerable).toBe(true);
    expect(ok.body.snapshot.asOfSeq).toBe(1);

    // Unknown evidence ID -> rejected to honest refusal!
    setAIProviderOverride(async () => ({
      answerable: true,
      answer: 'Invented fact.',
      evidenceIds: ['made_up_evidence'],
    }));
    const badEv = await request(app).post('/api/matches/demo/ask').send({ question: 'What is the weather?' });
    expect(badEv.status).toBe(200);
    expect(badEv.body.answerable).toBe(false);
    expect(badEv.body.answer).toBe(HONEST_REFUSAL);

    // Unsupported numerical claim despite valid evidence ID -> rejected to honest refusal!
    setAIProviderOverride(async () => ({
      answerable: true,
      answer: 'Mumbai Royals are 150/0 in 0.1 overs.',
      evidenceIds: ['current_score'],
    }));
    const badNum = await request(app).post('/api/matches/demo/ask').send({ question: 'Current score?' });
    expect(badNum.status).toBe(200);
    expect(badNum.body.answerable).toBe(false);
    expect(badNum.body.answer).toBe(HONEST_REFUSAL);

    // Provider outage -> HTTP 503 (never fabricates answer!)
    setAIProviderOverride(async () => {
      throw new AppError('Provider down', 503, 'AI_UNAVAILABLE');
    });
    expect((await request(app).post('/api/matches/demo/ask').send({ question: 'Top scorer?' })).status).toBe(503);
  });
});

describe('Innings summary idempotency (mocked LLM)', () => {
  it('persists exactly 3 highlights once per (matchId, cycleId, innings)', async () => {
    // End innings 1 quickly with 10 wickets
    for (let i = 0; i < 10; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('wicket') });
    }

    setAIProviderOverride(async () => ({
      highlights: [
        'Innings concluded at 0/10 in 1.4 overs.',
        'All ten batters were dismissed in the opening stint.',
        'Second innings target is set at 1 run.',
      ],
    }));

    const first = await generateInningsSummary({ matchId: 'demo', cycleId: 'demo-c1', innings: 1 });
    const second = await generateInningsSummary({ matchId: 'demo', cycleId: 'demo-c1', innings: 1 });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(await InningsSummary.countDocuments({})).toBe(1);

    const listRes = await request(app).get('/api/matches/demo/innings-summaries');
    expect(listRes.status).toBe(200);
    expect(listRes.body.summaries[0].highlights).toHaveLength(3);
  });
});
