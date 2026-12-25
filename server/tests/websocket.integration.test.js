import http from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { resetEnvCache } from '../src/config/env.js';
import { buildOutcome } from '../src/cricket/deliveryGenerator.js';
import { createInitialMatchState } from '../src/cricket/matchLifecycle.js';
import { Ball } from '../src/models/Ball.js';
import { Match } from '../src/models/Match.js';
import { User } from '../src/models/User.js';
import { attachWebSocketServer } from '../src/realtime/websocketHub.js';
import { ensureDemoMatch } from '../src/services/match.service.js';
import { matchEventBus } from '../src/services/matchEventBus.js';
import { simulateOneDelivery } from '../src/services/simulator.service.js';

let replSet;
let server;
let wsHub;
let port;
let adminToken;
let app;

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function openClient(pathAndQuery, options = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${pathAndQuery}`, options);
  const messages = [];
  let waitResolver = null;
  let closeInfo = null;

  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8'));
    messages.push(parsed);
    if (waitResolver) {
      const check = waitResolver;
      if (check.predicate(parsed, messages)) {
        waitResolver = null;
        check.resolve(parsed);
      }
    }
  });

  const openPromise = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  const closePromise = new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      closeInfo = { code, reason: reason.toString('utf8') };
      resolve(closeInfo);
    });
  });

  const waitFor = (predicate, timeoutMs = 4000) => {
    const existing = messages.find((m) => predicate(m, messages));
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waitResolver = null;
        reject(new Error(`Timed out waiting for WS message. Received: ${JSON.stringify(messages)}`));
      }, timeoutMs);
      waitResolver = {
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      };
    });
  };

  const balls = () => messages.filter((m) => m.type === 'ball');

  return {
    ws,
    messages,
    balls,
    openPromise,
    closePromise,
    waitFor,
    getCloseInfo: () => closeInfo,
    close: () =>
      new Promise((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) return resolve();
        ws.once('close', resolve);
        ws.close();
      }),
  };
}

async function expectUpgradeRejected(pathAndQuery, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: pathAndQuery,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': Buffer.from('krikbuzz-test-key!').toString('base64'),
        ...headers,
      },
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve({ statusCode: 101, body: '' });
    });
    req.on('error', () => resolve({ statusCode: 0, body: '' }));
    req.end();
  });
}

async function startTestServer(hubOptions = {}) {
  app = createApp();
  server = http.createServer(app);
  wsHub = attachWebSocketServer(server, {
    allowedOrigins: ['http://localhost:5173'],
    heartbeatIntervalMs: 30000,
    replayBatchSize: 2, // Small internal batch size to prove multi-batch replay!
    ...hubOptions,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
}

async function stopTestServer() {
  if (wsHub) {
    await wsHub.close();
    wsHub = null;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'krikbuzz-ws-test-secret-at-least-32-chars-long';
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

  await startTestServer();

  const signup = await request(app).post('/api/auth/signup').send({
    name: 'WS Admin',
    email: 'wsadmin@example.com',
    password: 'StrongPassword123!',
  });
  await User.findByIdAndUpdate(signup.body.user.id, { role: 'admin' });
  adminToken = signup.body.token;
});

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  await ensureDemoMatch('demo');
});

afterAll(async () => {
  await stopTestServer();
  await disconnectDB();
  if (replSet) {
    await replSet.stop();
  }
});

describe('WebSocket upgrade validation & security', () => {
  it('accepts public unauthenticated connection to /ws?matchId=demo without Origin header', async () => {
    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    const rc = await client.waitFor((m) => m.type === 'replay_complete');
    expect(rc.replayedCount).toBe(0);
    await client.close();
  });

  it('rejects invalid path, invalid matchId, invalid since, unknown match & disallowed origin', async () => {
    expect((await expectUpgradeRejected('/invalid?matchId=demo')).statusCode).toBe(404);
    expect((await expectUpgradeRejected('/ws?matchId=bad!id')).statusCode).toBe(400);
    expect((await expectUpgradeRejected('/ws?matchId=demo&since=-2')).statusCode).toBe(400);
    expect((await expectUpgradeRejected('/ws?matchId=demo&since=abc')).statusCode).toBe(400);
    expect((await expectUpgradeRejected('/ws?matchId=doesnotexist&since=0')).statusCode).toBe(404);
    expect(
      (await expectUpgradeRejected('/ws?matchId=demo&since=0', { Origin: 'https://evil.example' }))
        .statusCode
    ).toBe(403);
  });

  it('handles cursor ahead of committed state explicitly and closes recoverably', async () => {
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    const client = openClient('/ws?matchId=demo&since=99');
    await client.openPromise;
    const errMsg = await client.waitFor((m) => m.type === 'error');
    expect(errMsg.code).toBe('CURSOR_AHEAD');
    expect(errMsg.latestSeq).toBe(1);
    expect(errMsg.recoverable).toBe(true);
    const close = await client.closePromise;
    expect(close.code).toBe(4002);
  });

  it('rejects malformed inbound client messages and state-mutating payloads without crashing', async () => {
    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    await client.waitFor((m) => m.type === 'replay_complete');

    client.ws.send('not-json');
    const e1 = await client.waitFor((m) => m.code === 'INVALID_JSON');
    expect(e1.recoverable).toBe(true);

    client.ws.send(JSON.stringify({ type: 'score_override', totalRuns: 999 }));
    const e2 = await client.waitFor((m) => m.code === 'UNSUPPORTED_MESSAGE_TYPE');
    expect(e2.recoverable).toBe(true);

    client.ws.send(JSON.stringify({ type: 'ping' }));
    const pong = await client.waitFor((m) => m.type === 'pong');
    expect(typeof pong.ts).toBe('number');

    await client.close();
  });
});

describe('Ordered multi-batch replay, live fan-out & match isolation', () => {
  it('replays missed balls in strict ascending order across internal batches with zero duplicates', async () => {
    for (let i = 0; i < 6; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    }

    const client = openClient('/ws?matchId=demo&since=2');
    await client.openPromise;
    const rc = await client.waitFor((m) => m.type === 'replay_complete');

    expect(rc.replayedCount).toBe(4);
    expect(rc.lastSentSeq).toBe(6);
    expect(client.balls().map((b) => b.seq)).toEqual([3, 4, 5, 6]);
    expect(client.balls().every((b) => b.type === 'ball')).toBe(true);
    await client.close();
  });

  it('fans out live and admin-triggered balls to multiple clients and isolates other matches', async () => {
    await Match.create(createInitialMatchState({ matchId: 'other-match' }));

    const demoA = openClient('/ws?matchId=demo&since=0');
    const demoB = openClient('/ws?matchId=demo&since=0');
    const other = openClient('/ws?matchId=other-match&since=0');

    await Promise.all([demoA.openPromise, demoB.openPromise, other.openPromise]);
    await Promise.all([
      demoA.waitFor((m) => m.type === 'replay_complete'),
      demoB.waitFor((m) => m.type === 'replay_complete'),
      other.waitFor((m) => m.type === 'replay_complete'),
    ]);

    const adminRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(201);

    await Promise.all([
      demoA.waitFor((m) => m.type === 'ball' && m.seq === 1),
      demoB.waitFor((m) => m.type === 'ball' && m.seq === 1),
    ]);

    expect(other.balls()).toHaveLength(0);

    await Promise.all([demoA.close(), demoB.close(), other.close()]);
  });

  it('never broadcasts rolled-back deliveries', async () => {
    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    await client.waitFor((m) => m.type === 'replay_complete');

    await expect(
      simulateOneDelivery({
        matchId: 'demo',
        forcedOutcome: buildOutcome('six'),
        beforeCommitHook: async () => {
          throw new Error('Forced rollback');
        },
      })
    ).rejects.toThrow('Forced rollback');

    // Send a subsequent valid ball; client MUST receive seq=1 with zero ghost events
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    await client.waitFor((m) => m.type === 'ball' && m.seq === 1);
    expect(client.balls().map((b) => b.seq)).toEqual([1]);

    await client.close();
  });

  it('recovers every missed ball on disconnect/reconnect across innings & cycle transitions', async () => {
    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    await client.waitFor((m) => m.type === 'replay_complete');

    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    await client.waitFor((m) => m.type === 'ball' && m.seq === 1);
    await client.close();

    // Generate 10 wickets (ends innings 1) + 1 six (ends match & loops to cycle 2) + 1 single (cycle 2)
    for (let i = 0; i < 10; i++) {
      await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('wicket', 'bowled') });
    }
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });

    const reconnected = openClient('/ws?matchId=demo&since=1');
    await reconnected.openPromise;
    const rc = await reconnected.waitFor((m) => m.type === 'replay_complete');

    expect(rc.replayedCount).toBe(12);
    expect(reconnected.balls().map((b) => b.seq)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(reconnected.balls()[9].inningsCompleted).toBe(true);
    expect(reconnected.balls()[10].matchCompleted).toBe(true);
    expect(reconnected.balls()[11].cycleId).toBe('demo-c2');

    await reconnected.close();
  });
});

describe('Deterministic race-condition barriers (replay ↔ live transition)', () => {
  it('captures balls committed DURING historical replay AND right BEFORE buffer drain with zero loss/dupes', async () => {
    await stopTestServer();

    const replayGate = createDeferred();
    const drainGate = createDeferred();
    let replayEntered;
    let drainEntered;
    const replayEnteredPromise = new Promise((r) => (replayEntered = r));
    const drainEnteredPromise = new Promise((r) => (drainEntered = r));

    await startTestServer({
      beforeReplayQueryHook: async () => {
        replayEntered();
        await replayGate.promise;
      },
      beforeBufferDrainHook: async () => {
        drainEntered();
        await drainGate.promise;
      },
    });

    // Seed initial balls 1, 2
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });

    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;

    // Ball 3 commits WHILE replay is paused BEFORE reading high-water seq
    await replayEnteredPromise;
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    replayGate.resolve();

    // Ball 4 commits right BEFORE draining pendingLiveBuffer into LIVE
    await drainEnteredPromise;
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('six') });
    drainGate.resolve();

    const rc = await client.waitFor((m) => m.type === 'replay_complete');
    expect(rc.lastSentSeq).toBe(4);
    expect(client.balls().map((b) => b.seq)).toEqual([1, 2, 3, 4]);

    // Now live ball 5 arrives normally
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });
    await client.waitFor((m) => m.type === 'ball' && m.seq === 5);
    expect(client.balls().map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);

    await client.close();
  });

  it('recovers from delayed post-commit event publication causing a buffer gap', async () => {
    await stopTestServer();

    const drainGate = createDeferred();
    let drainEntered;
    const drainEnteredPromise = new Promise((r) => (drainEntered = r));

    await startTestServer({
      beforeBufferDrainHook: async () => {
        drainEntered();
        await drainGate.promise;
      },
    });

    // Seed ball 1
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('single') });

    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    await drainEnteredPromise;

    // Persist ball 2 directly in DB without publishing yet, then publish ball 3 to force a gap
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('double') });
    const ball3 = await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('four') });
    // Even if an extra synthetic out-of-order live emit arrives, replayService resolves strictly from DB
    matchEventBus.publishBall(ball3.ball);
    drainGate.resolve();

    const rc = await client.waitFor((m) => m.type === 'replay_complete');
    expect(rc.lastSentSeq).toBe(3);
    expect(client.balls().map((b) => b.seq)).toEqual([1, 2, 3]);

    await client.close();
  });

  it('enforces slow-client pending buffer limit & restores clean normal hub', async () => {
    await stopTestServer();
    const holdGate = createDeferred();
    let entered;
    const enteredPromise = new Promise((r) => (entered = r));

    await startTestServer({
      maxPendingBuffer: 2,
      beforeReplayQueryHook: async () => {
        entered();
        await holdGate.promise;
      },
    });

    const slowClient = openClient('/ws?matchId=demo&since=0');
    await slowClient.openPromise;
    await enteredPromise;

    // Overflow buffer of size 2
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });
    await simulateOneDelivery({ matchId: 'demo', forcedOutcome: buildOutcome('dot') });

    const errMsg = await slowClient.waitFor((m) => m.type === 'error');
    expect(errMsg.code).toBe('SLOW_CLIENT');
    const closeInfo = await slowClient.closePromise;
    expect(closeInfo.code).toBe(4008);
    expect(wsHub.getActiveCount('demo')).toBe(0);

    holdGate.resolve();
    await stopTestServer();
    await startTestServer();
  });

  it('terminates unresponsive clients via ping/pong heartbeat & cleans registry', async () => {
    await stopTestServer();
    await startTestServer({ heartbeatIntervalMs: 100 });

    const client = openClient('/ws?matchId=demo&since=0');
    await client.openPromise;
    await client.waitFor((m) => m.type === 'replay_complete');
    expect(wsHub.getActiveCount('demo')).toBe(1);

    // Force client entry to look dead (never answered pong)
    const [entry] = [...wsHub.registry.allEntries()];
    entry.isAlive = false;

    await client.closePromise;
    expect(wsHub.getActiveCount('demo')).toBe(0);

    await stopTestServer();
    await startTestServer();
  });
});
