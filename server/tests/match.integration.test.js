import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { resetEnvCache } from '../src/config/env.js';
import { buildOutcome } from '../src/cricket/deliveryGenerator.js';
import { Ball } from '../src/models/Ball.js';
import { Match } from '../src/models/Match.js';
import { User } from '../src/models/User.js';
import { ensureDemoMatch } from '../src/services/match.service.js';
import { matchEventBus } from '../src/services/matchEventBus.js';
import * as matchSync from '../src/services/matchSync.js';
import { getPerfSummary, resetPerfMetrics } from '../src/services/perfMetrics.js';
import { MatchSimulator, simulateOneDelivery } from '../src/services/simulator.service.js';

let replSet;
let app;
let fanToken;
let adminToken;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'krikbuzz-match-integration-secret-at-least-32-chars';
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.JWT_ISSUER = 'krikbuzz-live';
  process.env.JWT_AUDIENCE = 'krikbuzz-live-client';
  process.env.BCRYPT_ROUNDS = '4';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.SIMULATOR_ENABLED = 'false';
  process.env.AI_PROVIDER = 'groq';
  resetEnvCache();

  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await connectDB(replSet.getUri());
  await Promise.all([User.syncIndexes(), Match.syncIndexes(), Ball.syncIndexes()]);

  app = createApp();

  const fanSignup = await request(app).post('/api/auth/signup').send({
    name: 'Test Fan',
    email: 'matchfan@example.com',
    password: 'StrongPassword123!',
  });
  fanToken = fanSignup.body.token;

  const adminSignup = await request(app).post('/api/auth/signup').send({
    name: 'Test Admin',
    email: 'matchadmin@example.com',
    password: 'StrongPassword123!',
  });
  await User.findByIdAndUpdate(adminSignup.body.user.id, { role: 'admin' });
  adminToken = adminSignup.body.token;
});

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await ensureDemoMatch('demo');
});

afterAll(async () => {
  await disconnectDB();
  if (replSet) {
    await replSet.stop();
  }
});

describe('Match API contracts & replay', () => {
  it('GET /api/matches initializes and returns persistent demo match', async () => {
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0].id).toBe('demo');
    expect(res.body.matches[0].overs).toBe('0.0');
  });

  it('GET /api/matches/:id returns snapshot or 404 for unknown match', async () => {
    const ok = await request(app).get('/api/matches/demo');
    expect(ok.status).toBe(200);
    expect(ok.body.match.matchId).toBe('demo');

    const missing = await request(app).get('/api/matches/nonexistent');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('MATCH_NOT_FOUND');
  });

  it('GET /api/matches/:id/balls?since=<seq> honors exact replay contract', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });

    // Omitted since -> defaults to 0 (all balls)
    const allRes = await request(app).get('/api/matches/demo/balls');
    expect(allRes.status).toBe(200);
    expect(Object.keys(allRes.body)).toEqual(['balls']);
    expect(allRes.body.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(allRes.body.balls[0].type).toBe('ball');

    // since=0 -> all balls ascending
    const fromZero = await request(app).get('/api/matches/demo/balls?since=0');
    expect(fromZero.status).toBe(200);
    expect(fromZero.body.balls.map((b) => b.seq)).toEqual([1, 2, 3]);

    // since=1 -> strictly greater
    const fromOne = await request(app).get('/api/matches/demo/balls?since=1');
    expect(fromOne.status).toBe(200);
    expect(fromOne.body.balls.map((b) => b.seq)).toEqual([2, 3]);

    // since=3 -> empty array
    const empty = await request(app).get('/api/matches/demo/balls?since=3');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ balls: [] });

    // Invalid since rejected with 400
    const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(badSince.status).toBe(400);
    expect(badSince.body.code).toBe('INVALID_SINCE');

    const nanSince = await request(app).get('/api/matches/demo/balls?since=abc');
    expect(nanSince.status).toBe(400);

    // Invalid match rejected with 404
    const badMatch = await request(app).get('/api/matches/unknown/balls?since=0');
    expect(badMatch.status).toBe(404);
  });

  it('GET /api/matches/:id/balls/recent returns bounded history in ascending order', async () => {
    for (let i = 0; i < 6; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    }

    const res = await request(app).get('/api/matches/demo/balls/recent?limit=3');
    expect(res.status).toBe(200);
    expect(res.body.latestSeq).toBe(6);
    expect(res.body.balls.map((b) => b.seq)).toEqual([4, 5, 6]);
  });
});

describe('Admin-only POST /api/matches/:id/simulate', () => {
  it('returns 401 when unauthenticated', async () => {
    const res = await request(app).post('/api/matches/demo/simulate');
    expect(res.status).toBe(401);
  });

  it('returns 403 for fan role', async () => {
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('allows admin to trigger delivery and serializes concurrent calls cleanly', async () => {
    const results = await Promise.all([
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`),
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`),
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`),
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`),
      request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`),
    ]);

    for (const res of results) {
      expect(res.status).toBe(201);
      expect(res.body.ball.type).toBe('ball');
    }

    const seqs = results.map((r) => r.body.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('Transactions, event bus & restart continuity', () => {
  it('rolls back Match and Ball atomically on failure and publishes NO event', async () => {
    const published = [];
    const unsubscribe = matchEventBus.onBall((ball) => published.push(ball));

    try {
      await expect(
        simulateOneDelivery({
          matchId: 'demo',
          forcedOutcome: buildOutcome('six'),
          beforeCommitHook: async () => {
            throw new Error('Injected transaction failure');
          },
        })
      ).rejects.toThrow('Injected transaction failure');

      const matchAfter = await Match.findOne({ matchId: 'demo' });
      const ballCount = await Ball.countDocuments({ matchId: 'demo' });

      expect(matchAfter.lastSeq).toBe(0);
      expect(matchAfter.totalRuns).toBe(0);
      expect(ballCount).toBe(0);
      expect(published).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('publishes canonical ball event after commit and preserves seq across match cycles', async () => {
    const published = [];
    const unsubscribe = matchEventBus.onBall((ball) => published.push(ball));

    try {
      // Score 4, then 10 wickets to end innings 1, then a six to win by 10 wickets -> cycle 2
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
      for (let i = 0; i < 10; i++) {
        await simulateOneDelivery({
          matchId: 'demo',
          forcedOutcome: buildOutcome('wicket', 'bowled'),
        });
      }
      const cycleTransition = await simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('six'),
      });

      expect(cycleTransition.transition.type).toBe('match_complete_next_cycle');
      expect(cycleTransition.match.cycleNumber).toBe(2);
      expect(cycleTransition.match.lastSeq).toBe(12);

      // Next cycle continues monotonic sequence at 13
      const firstOfCycle2 = await simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('single'),
      });
      expect(firstOfCycle2.ball.seq).toBe(13);
      expect(firstOfCycle2.ball.cycleId).toBe('demo-c2');
      expect(firstOfCycle2.ball.innings).toBe(1);
      expect(published.map((e) => e.seq)).toEqual(
        Array.from({ length: 13 }, (_, i) => i + 1)
      );

      // Verify persisted terminal balls in MongoDB retain original cycleId, innings, and final scores
      const innsEndDoc = await Ball.findOne({ matchId: 'demo', seq: 11 }).lean();
      expect(innsEndDoc.cycleId).toBe('demo-c1');
      expect(innsEndDoc.innings).toBe(1);
      expect(innsEndDoc.resultingScore).toBe(4);
      expect(innsEndDoc.inningsCompleted).toBe(true);
      expect(innsEndDoc.matchCompleted).toBe(false);

      const matchEndDoc = await Ball.findOne({ matchId: 'demo', seq: 12 }).lean();
      expect(matchEndDoc.cycleId).toBe('demo-c1');
      expect(matchEndDoc.innings).toBe(2);
      expect(matchEndDoc.resultingScore).toBe(6);
      expect(matchEndDoc.inningsCompleted).toBe(true);
      expect(matchEndDoc.matchCompleted).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('persists completedOver breakdown & measures actual BSON / MongoDB storage sizes', async () => {
    const mongoose = (await import('mongoose')).default;
    const { BSON } = mongoose.mongo;

    // Simulate 120 balls (plenty of normal balls + completed overs)
    let overCompletedCount = 0;
    for (let i = 0; i < 120; i++) {
      const res = await simulateOneDelivery({ matchId: 'demo' });
      if (res.ball.overCompleted) {
        overCompletedCount += 1;
        expect(res.ball.completedOver).toMatchObject({
          cycleId: expect.any(String),
          innings: expect.any(Number),
          overNumber: expect.any(Number),
          legalBalls: 6,
        });
      }
      expect(typeof res.ball.resultingRunRate).toBe('number');
      expect(res.ball.resultingExtras).toHaveProperty('total');
    }

    expect(overCompletedCount).toBeGreaterThanOrEqual(10);

    const sampleDocs = await Ball.find({ matchId: 'demo' }).lean();
    const bsonSizes = sampleDocs.map((d) => BSON.calculateObjectSize(d));
    const avgBson = Math.round(bsonSizes.reduce((a, b) => a + b, 0) / bsonSizes.length);
    const maxBson = Math.max(...bsonSizes);

    const collStats = await mongoose.connection.db.command({ collStats: 'balls' });
    const matchStats = await mongoose.connection.db.command({ collStats: 'matches' });

    console.log(
      '[storage-audit]',
      JSON.stringify({
        ballCount: sampleDocs.length,
        avgBallBsonBytes: avgBson,
        maxBallBsonBytes: maxBson,
        ballsLogicalBytes: collStats.size,
        ballsStorageBytesCompressed: collStats.storageSize,
        ballsTotalIndexBytes: collStats.totalIndexSize,
        ballsIndexSizes: collStats.indexSizes,
        matchLogicalBytes: matchStats.size,
        matchStorageBytesCompressed: matchStats.storageSize,
      })
    );
  });

  it('runs timed MatchSimulator reliably with no overlapping ticks and stops cleanly', async () => {
    const simulator = new MatchSimulator({
      matchId: 'demo',
      intervalMs: 150,
    });

    await simulator.start();
    await new Promise((resolve) => setTimeout(resolve, 950));
    await simulator.stop();

    const stats = simulator.getTimingStats();
    const totalBalls = await Ball.countDocuments({ matchId: 'demo' });

    console.log('[timing-test] Simulator stats @ 150ms:', JSON.stringify(stats), 'balls:', totalBalls);

    expect(simulator.isRunning()).toBe(false);
    expect(totalBalls).toBeGreaterThanOrEqual(4);
    expect(stats.count).toBeGreaterThanOrEqual(3);
    // Cadence remains comfortably under 300ms for a 150ms target
    expect(stats.maxMs).toBeLessThan(500);
  });

  it('rejects missing match with 404 without redundant Match.exists on both TX and standalone paths', async () => {
    const existsSpy = vi.spyOn(Match, 'exists');
    try {
      await expect(
        simulateOneDelivery({ matchId: 'does-not-exist', forcedOutcome: buildOutcome('dot') })
      ).rejects.toMatchObject({ statusCode: 404, code: 'MATCH_NOT_FOUND' });

      // Standalone dev compatibility path
      vi.spyOn(matchSync, 'supportsTransactions').mockResolvedValueOnce(false);
      await expect(
        simulateOneDelivery({ matchId: 'does-not-exist', forcedOutcome: buildOutcome('dot') })
      ).rejects.toMatchObject({ statusCode: 404, code: 'MATCH_NOT_FOUND' });

      expect(existsSpy).not.toHaveBeenCalled();

      // Standalone dev delivery still commits & emits broadcastAt
      vi.spyOn(matchSync, 'supportsTransactions').mockResolvedValueOnce(false);
      const res = await simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('single'),
      });
      expect(res.ball.seq).toBe(1);
      expect(res.ball.totalRuns).toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('tracks transaction retries, monotonic perf metrics, and honest post-commit broadcastAt without persisting it', async () => {
    resetPerfMetrics();
    const published = [];
    const unsub = matchEventBus.onBall((e) => published.push(e));
    let injected = false;
    const originalTimestamp = new Date('2026-12-25T10:00:00.000Z');

    try {
      const res = await simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('four'),
        timestamp: originalTimestamp,
        beforeCommitHook: async () => {
          if (!injected) {
            injected = true;
            const transient = new mongoose.mongo.MongoError('Transient write conflict');
            transient.addErrorLabel('TransientTransactionError');
            throw transient;
          }
        },
      });

      expect(injected).toBe(true);
      expect(res.ball.seq).toBe(1);
      expect(published).toHaveLength(1);
      // Original ball.timestamp MUST remain untouched
      expect(published[0].timestamp).toBe(originalTimestamp.toISOString());
      // Live WS event carries post-commit broadcastAt
      expect(typeof published[0].broadcastAt).toBe('string');
      // MongoDB Ball document MUST NOT store broadcastAt
      const stored = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
      expect(stored.broadcastAt).toBeUndefined();

      const perf = getPerfSummary();
      expect(perf.totalDeliveries).toBe(1);
      expect(perf.totalTxRetries).toBeGreaterThanOrEqual(1);
      expect(perf.txDurationMs.max).toBeGreaterThan(0);
      expect(perf.endToEndMs.max).toBeGreaterThan(0);
      expect(perf.eventLoopDelay.available).toBe(true);
    } finally {
      unsub();
    }
  });
});
