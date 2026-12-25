import http from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { resetEnvCache } from '../src/config/env.js';
import { buildOutcome } from '../src/cricket/deliveryGenerator.js';
import { Ball } from '../src/models/Ball.js';
import { Match } from '../src/models/Match.js';
import { Prediction } from '../src/models/Prediction.js';
import { User } from '../src/models/User.js';
import { attachWebSocketServer } from '../src/realtime/websocketHub.js';
import { ensureDemoMatch } from '../src/services/match.service.js';
import {
  recoverUnsettledPredictions,
  settleCompletedOver,
} from '../src/services/prediction.service.js';
import {
  resetTransactionSupportCache,
  simulateOneDelivery,
} from '../src/services/simulator.service.js';

let replSet;
let server;
let wsHub;
let port;
let app;

async function signupFan(email, name) {
  const res = await request(app).post('/api/auth/signup').send({
    email,
    name,
    password: 'StrongPassword123!',
  });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

function connectWs(since = 0) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
  const messages = [];
  let replayDone;
  const ready = new Promise((resolve, reject) => {
    replayDone = resolve;
    ws.on('error', reject);
  });
  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8'));
    messages.push(parsed);
    if (parsed.type === 'replay_complete') replayDone();
  });
  return { ws, messages, ready };
}

const waitForMsg = async (messages, predicate, timeoutMs = 4000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = messages.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for WebSocket message.');
};

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = replSet.getUri();
  process.env.JWT_SECRET = 'test-jwt-secret-milestone-4-at-least-32-chars!!';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.SIMULATOR_ENABLED = 'false';
  process.env.AI_PROVIDER = 'groq';
  resetEnvCache();
  resetTransactionSupportCache();

  await connectDB(process.env.MONGODB_URI);
  await Promise.all([
    User.syncIndexes(),
    Match.syncIndexes(),
    Ball.syncIndexes(),
    Prediction.syncIndexes(),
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
  await wsHub?.close();
  await new Promise((resolve) => server?.close(resolve));
  await disconnectDB();
  await replSet?.stop();
});

beforeEach(async () => {
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Prediction.deleteMany({}),
    User.deleteMany({}),
  ]);
  await ensureDemoMatch('demo');
});

describe('POST /api/matches/:id/predictions — auth, validation, uniqueness & locking', () => {
  it('enforces Bearer JWT authentication and strict schema (blocks mass assignment)', async () => {
    const noAuth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(noAuth.status).toBe(401);

    const { token } = await signupFan('fan1@example.com', 'Fan One');

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '100+' });
    expect(badBucket.status).toBe(400);

    const massAssign = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10', pointsAwarded: 10 });
    expect(massAssign.status).toBe(400);

    const unknownMatch = await request(app)
      .post('/api/matches/nonexistent/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unknownMatch.status).toBe(404);
  });

  it('accepts valid predictions for all 3 buckets and rejects sequential & concurrent duplicates', async () => {
    const f1 = await signupFan('a@example.com', 'Alice');
    const f2 = await signupFan('b@example.com', 'Bob');
    const f3 = await signupFan('c@example.com', 'Cara');

    const r1 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${f1.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    const r2 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${f2.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    const r3 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${f3.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    expect([r1.status, r2.status, r3.status]).toEqual([201, 201, 201]);

    // Sequential duplicate rejected
    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${f1.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DUPLICATE_PREDICTION');

    // Concurrent duplicate burst on Over 2 (after ball 1 locks Over 1)
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${f1.token}`)
          .send({ innings: 1, over: 2, bucket: '6-10' })
      )
    );
    const createdCount = burst.filter((r) => r.status === 201).length;
    const conflictCount = burst.filter((r) => r.status === 409).length;
    expect(createdCount).toBe(1);
    expect(conflictCount).toBe(4);
  });

  it('locks target over immediately on first-ball WIDE, NO-BALL, and LEGAL delivery', async () => {
    const { token } = await signupFan('lock@example.com', 'Lock Tester');

    // First-ball WIDE locks Over 1 even though legalBalls === 0
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('wide') });
    const afterWide = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(afterWide.status).toBe(409);
    expect(afterWide.body.code).toBe('OVER_LOCKED');

    // Finish Over 1 cleanly (6 legal balls)
    for (let i = 0; i < 6; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    }

    // Completed over rejected
    const completed = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(completed.status).toBe(409);
    expect(completed.body.code).toBe('OVER_COMPLETED');

    // First-ball NO-BALL locks Over 2 even though legalBalls === 6
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('no_ball') });
    const afterNoBall = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(afterNoBall.status).toBe(409);
    expect(afterNoBall.body.code).toBe('OVER_LOCKED');

    // Over 3 IS open
    const over3 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 3, bucket: '6-10' });
    expect(over3.status).toBe(201);
  });

  it('serializes race between prediction submission and first delivery in BOTH orderings', async () => {
    const fA = await signupFan('racea@example.com', 'Race A');
    const fB = await signupFan('raceb@example.com', 'Race B');

    // Ordering 1: submission invoked right before first delivery -> prediction accepted, then ball commits
    const p1 = request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fA.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    const d1 = simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    const [res1] = await Promise.all([p1, d1]);
    expect([201, 409]).toContain(res1.status);
    // Whichever won lock, DB state must be strictly consistent
    const savedA = await Prediction.findOne({ userId: fA.user.id, over: 1 }).lean();
    if (res1.status === 201) expect(savedA).toBeTruthy();
    else expect(savedA).toBeNull();

    // Ordering 2: first delivery already committed before submission -> strictly rejected
    const resB = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fB.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(resB.status).toBe(409);
    expect(resB.body.code).toBe('OVER_LOCKED');
  });
});

describe('Transactional settlement (with extras), idempotency, recovery, cycles & WS', () => {
  it('includes wides & no-balls in settled over total, broadcasts WS without incrementing seq, and hides private picks', async () => {
    const fanExact = await signupFan('exact@example.com', 'Exact Fan');
    const fanAdj = await signupFan('adj@example.com', 'Adjacent Fan');
    const fanMiss = await signupFan('miss@example.com', 'Miss Fan');

    // Fan predictions for Over 1:
    // We will score: 1 wide (+1) + 1 no_ball (+1) + 6 + 6 + dot + dot + dot + dot = 14 runs -> "11+"
    // Exact Fan -> "11+" (10 pts), Adjacent -> "6-10" (3 pts), Miss -> "0-5" (0 pts)
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanAdj.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanMiss.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });

    const client = connectWs(0);
    await client.ready;

    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('wide') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('no_ball') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    const finalRes = await simulateOneDelivery({
      matchId: 'demo',
      forcedOutcome: buildOutcome('dot'),
    });

    const settledMsg = await waitForMsg(client.messages, (m) => m.type === 'prediction_settled');
    const boardMsg = await waitForMsg(client.messages, (m) => m.type === 'leaderboard');
    const windowMsg = await waitForMsg(
      client.messages,
      (m) => m.type === 'prediction_window' && m.window?.lockedOver === 1
    );

    expect(windowMsg.window.eligibleOver).toBe(2);
    expect(settledMsg).toMatchObject({
      type: 'prediction_settled',
      matchId: 'demo',
      innings: 1,
      over: 1,
      actualRuns: 14,
      actualBucket: '11+',
      settledCount: 3,
      settlementSeq: finalRes.ball.seq,
    });
    // Non-ball events must NOT contain private picks or increment ball seq
    expect(settledMsg.bucket).toBeUndefined();
    expect(settledMsg.userId).toBeUndefined();
    expect(boardMsg.leaderboard.length).toBe(3);

    // Ball seq stayed strictly sequential (8 deliveries total)
    const ballSeqs = client.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(ballSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    // Verify idempotency: re-running settlement settles 0 additional records and never doubles points
    const repeat = await settleCompletedOver({
      matchId: 'demo',
      cycleId: 'demo-c1',
      innings: 1,
      over: 1,
      actualRuns: 14,
      settlementSeq: finalRes.ball.seq,
    });
    expect(repeat.settledCount).toBe(0);

    // Leaderboard ranking, deterministic tie-breaking, and strict privacy
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard.map((r) => [r.displayName, r.totalPoints])).toEqual([
      ['Exact Fan', 10],
      ['Adjacent Fan', 3],
      ['Miss Fan', 0],
    ]);
    const serialized = JSON.stringify(lbRes.body);
    expect(serialized).not.toContain('exact@example.com');
    expect(serialized).not.toContain('passwordHash');

    client.ws.close();
  });

  it('never broadcasts settlement/leaderboard when the MongoDB transaction rolls back', async () => {
    const { token } = await signupFan('rb@example.com', 'Rollback Fan');
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });

    for (let i = 0; i < 5; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    }

    const client = connectWs(5);
    await client.ready;

    await expect(
      simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('dot'),
        beforeCommitHook: async () => {
          throw new Error('Simulated transaction abort');
        },
      })
    ).rejects.toThrow('Simulated transaction abort');

    await new Promise((r) => setTimeout(r, 150));
    expect(client.messages.some((m) => m.type === 'prediction_settled')).toBe(false);
    expect(client.messages.some((m) => m.type === 'leaderboard')).toBe(false);
    const pred = await Prediction.findOne({ over: 1 }).lean();
    expect(pred.status).toBe('pending');
    expect(pred.pointsAwarded).toBe(0);

    client.ws.close();
  });

  it('recovers unsettled predictions after a simulated crash/restart', async () => {
    const { token } = await signupFan('rec@example.com', 'Recovery Fan');
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    // Complete Over 1 with 8 runs (2x four + 4x dot)
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    for (let i = 0; i < 4; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    }

    // Rewind prediction back to pending to simulate crash before settlement
    await Prediction.updateOne(
      { over: 1 },
      { $set: { status: 'pending', actualRuns: null, actualBucket: null, pointsAwarded: 0 } }
    );

    const recovery = await recoverUnsettledPredictions('demo');
    expect(recovery.recoveredSettled).toBe(1);

    const settled = await Prediction.findOne({ over: 1 }).lean();
    expect(settled.status).toBe('settled');
    expect(settled.actualRuns).toBe(8);
    expect(settled.actualBucket).toBe('6-10');
    expect(settled.pointsAwarded).toBe(10);
  });

  it('voids incomplete final over on early innings end and isolates match cycles', async () => {
    const { token } = await signupFan('cycle@example.com', 'Cycle Fan');
    // Predict Over 1 of innings 1 -> simulate 10 wickets (all out in 1.4 overs)
    // First predict Over 2 (incomplete final over) after ball 1.1
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });

    // 10 wickets total -> ends innings 1 at 1.5 overs (Over 2 incomplete!)
    for (let i = 0; i < 10; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('wicket') });
    }

    const matchAfterInnings1 = await Match.findOne({ matchId: 'demo' }).lean();
    expect(matchAfterInnings1.innings).toBe(2);

    const voided = await Prediction.findOne({ innings: 1, over: 2 }).lean();
    expect(voided.status).toBe('void');
    expect(voided.pointsAwarded).toBe(0);

    // Reject stale cycle submission cleanly
    const stale = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 2, over: 1, bucket: '6-10', cycleId: 'stale-cycle-id' });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_CYCLE');

    // Empty leaderboard returns cleanly with 0 participants
    const emptyLb = await request(app).get('/api/matches/demo/leaderboard');
    expect(emptyLb.status).toBe(200);
    expect(emptyLb.body.totalParticipants).toBe(0);
    expect(emptyLb.body.leaderboard).toEqual([]);
  });

  it('bulk-settles 15 predictions atomically across exact/adjacent/miss buckets, rolls back cleanly, and stays idempotent', async () => {
    const users = await User.insertMany(
      Array.from({ length: 15 }, (_, i) => ({
        name: `Bulk Fan ${i + 1}`,
        email: `bulk${i + 1}@example.com`,
        passwordHash: '$2b$04$abcdefghijklmnopqrstuv123456789012345678901234567890',
        role: 'fan',
      }))
    );

    // 5 exact ("6-10" -> 10 pts), 5 adjacent ("0-5" -> 3 pts), 5 adjacent ("11+" -> 3 pts)
    // Actual over total will be 8 runs ("6-10") -> 5*10 + 5*3 + 5*3 = 80 total points
    const buckets = ['6-10', '0-5', '11+'];
    await Prediction.insertMany(
      users.map((u, idx) => ({
        userId: u._id,
        matchId: 'demo',
        cycleId: 'demo-c1',
        innings: 1,
        over: 1,
        bucket: buckets[idx % 3],
        status: 'pending',
        pointsAwarded: 0,
      }))
    );

    // Play 5 legal balls totaling 8 runs (4 + 4 + 0 + 0 + 0)
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    for (let i = 0; i < 3; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    }

    // 1. Force abort on final ball of over -> ZERO partial settlements!
    await expect(
      simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('dot'),
        beforeCommitHook: async () => {
          throw new Error('Forced bulk settlement rollback');
        },
      })
    ).rejects.toThrow('Forced bulk settlement rollback');
    expect(await Prediction.countDocuments({ status: 'pending' })).toBe(15);
    expect(await Prediction.countDocuments({ status: 'settled' })).toBe(0);

    // 2. Retry final ball cleanly -> all 15 settled in a single bulkWrite!
    const done = await simulateOneDelivery({
      matchId: 'demo',
      forcedOutcome: buildOutcome('dot'),
    });
    expect(await Prediction.countDocuments({ status: 'settled' })).toBe(15);
    expect(await Prediction.countDocuments({ status: 'pending' })).toBe(0);

    const allSettled = await Prediction.find({ matchId: 'demo', over: 1 }).lean();
    const sumPoints = allSettled.reduce((sum, p) => sum + p.pointsAwarded, 0);
    expect(sumPoints).toBe(80);
    expect(allSettled.every((p) => p.actualRuns === 8 && p.actualBucket === '6-10')).toBe(true);

    // 3. Duplicate settlement call settles 0 additional records (strict idempotency)
    const repeat = await settleCompletedOver({
      matchId: 'demo',
      cycleId: 'demo-c1',
      innings: 1,
      over: 1,
      actualRuns: 8,
      settlementSeq: done.ball.seq,
    });
    expect(repeat.settledCount).toBe(0);

    // 4. Leaderboard totals match exactly
    const lbRes = await request(app).get('/api/matches/demo/leaderboard?limit=20');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.totalParticipants).toBe(15);
    expect(lbRes.body.leaderboard.reduce((sum, r) => sum + r.totalPoints, 0)).toBe(80);
  });
});
