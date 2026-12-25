import WebSocket from 'ws';

/**
 * Reproducible 50-client native WebSocket load test + concurrent reconnect storm.
 *
 * Usage:
 *   npm run test:load
 *   WS_LOAD_URL=wss://your-deploy.example.com/ws?matchId=demo npm run test:load
 */
const TARGET_WS_URL = process.env.WS_LOAD_URL || 'ws://localhost:5000/ws?matchId=demo';
const API_BASE_URL =
  process.env.API_LOAD_URL ||
  TARGET_WS_URL.replace(/^ws:/, 'http:')
    .replace(/^wss:/, 'https:')
    .replace(/\/ws.*$/, '');
const CLIENT_COUNT = Number(process.env.LOAD_CLIENTS || 50);
const DURATION_MS = Number(process.env.LOAD_DURATION_MS || 62000);
const RECONNECT_SUBSET = Number(process.env.LOAD_RECONNECT_SUBSET || 12);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

function summarize(values) {
  if (values.length === 0) {
    return { count: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0, over1000ms: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const avg = Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 100) / 100;
  return {
    count: sorted.length,
    avg,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Math.round(sorted[sorted.length - 1] * 100) / 100,
    over1000ms: sorted.filter((ms) => ms > 1000).length,
  };
}

/**
 * Estimates clock offset (`serverMs - localMs`) from HTTP `Date` headers.
 * HTTP `Date` has 1-second resolution, so uncertainty includes +/-500ms + RTT/2.
 */
async function estimateClockOffset() {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    try {
      const t0 = Date.now();
      const res = await fetch(`${API_BASE_URL}/api/health`);
      const t1 = Date.now();
      const serverDateMs = Date.parse(res.headers.get('date') || '');
      if (Number.isFinite(serverDateMs)) {
        const rttMs = t1 - t0;
        const localMidMs = (t0 + t1) / 2;
        samples.push({
          rttMs,
          offsetMs: Math.round(serverDateMs + 500 - localMidMs),
          uncertaintyMs: Math.round(500 + rttMs / 2),
        });
      }
    } catch {
      /* ignore individual probe failures */
    }
    await sleep(200);
  }
  if (samples.length === 0) {
    return { available: false, estimatedOffsetMs: null, uncertaintyMs: null, avgRttMs: null };
  }
  const avgOffset = Math.round(samples.reduce((a, s) => a + s.offsetMs, 0) / samples.length);
  const maxUncertainty = Math.max(...samples.map((s) => s.uncertaintyMs));
  const avgRttMs = Math.round(samples.reduce((a, s) => a + s.rttMs, 0) / samples.length);
  return {
    available: true,
    estimatedOffsetMs: avgOffset,
    uncertaintyMs: maxUncertainty,
    avgRttMs,
    samples: samples.length,
  };
}

function buildUrl(since) {
  const url = new URL(TARGET_WS_URL);
  url.searchParams.set('since', String(since));
  return url.toString();
}

function connectClient(id, since, onBall) {
  return new Promise((resolve) => {
    const ws = new WebSocket(buildUrl(since));
    const state = {
      id,
      ws,
      connected: false,
      replayed: false,
      lastSeq: since,
      seen: new Set(),
      liveSeqs: [],
      latencies: [],
      broadcastLatencies: [],
      arrivalsBySeq: new Map(),
      duplicates: 0,
      outOfOrder: 0,
      replayedSeqs: [],
      errors: 0,
    };

    const timeout = setTimeout(() => {
      if (!state.replayed) resolve({ ok: false, state });
    }, 10000);

    ws.on('message', (data) => {
      const receivedAt = Date.now();
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        state.errors += 1;
        return;
      }

      if (msg.type === 'replay_complete') {
        state.connected = true;
        state.replayed = true;
        state.lastSeq = Math.max(state.lastSeq, msg.lastSentSeq || 0);
        clearTimeout(timeout);
        resolve({ ok: true, state });
        return;
      }

      if (msg.type === 'ball') {
        if (state.seen.has(msg.seq)) {
          state.duplicates += 1;
          return;
        }
        if (msg.seq <= state.lastSeq) {
          state.outOfOrder += 1;
        }
        state.seen.add(msg.seq);
        state.lastSeq = Math.max(state.lastSeq, msg.seq);

        if (!state.replayed) {
          state.replayedSeqs.push(msg.seq);
        } else {
          state.liveSeqs.push(msg.seq);
          state.arrivalsBySeq.set(msg.seq, receivedAt);
          const serverTs = new Date(msg.timestamp).getTime();
          if (Number.isFinite(serverTs)) {
            state.latencies.push(Math.max(0, receivedAt - serverTs));
          }
          if (msg.broadcastAt) {
            const broadcastTs = new Date(msg.broadcastAt).getTime();
            if (Number.isFinite(broadcastTs)) {
              state.broadcastLatencies.push(Math.max(0, receivedAt - broadcastTs));
            }
          }
        }
        onBall?.(state, msg);
      }
    });

    ws.on('error', () => {
      state.errors += 1;
      clearTimeout(timeout);
      resolve({ ok: false, state });
    });
  });
}

async function closeClients(clients) {
  await Promise.all(
    clients.map(
      (c) =>
        new Promise((resolve) => {
          if (!c.ws || c.ws.readyState === WebSocket.CLOSED) return resolve();
          c.ws.once('close', resolve);
          c.ws.close(1000, 'Load test complete');
          setTimeout(() => {
            try {
              c.ws.terminate();
            } catch {
              // ignore
            }
            resolve();
          }, 1500).unref();
        })
    )
  );
}

async function runSteadyLoadTest() {
  const clockSync = await estimateClockOffset();
  const snapRes = await fetch(`${API_BASE_URL}/api/matches/demo`);
  const snap = await snapRes.json();
  const startCursor = snap.match.lastSeq;

  console.log(`\n=== 50-Client Steady Live Load Test (${DURATION_MS / 1000}s) ===`);
  console.log(`Target: ${TARGET_WS_URL} | Starting cursor: ${startCursor}`);

  const results = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, i) => connectClient(i + 1, startCursor))
  );

  const healthy = results.filter((r) => r.ok).map((r) => r.state);
  const failedCount = results.length - healthy.length;

  // Reset live tracking window right after ALL clients reach LIVE
  const windowStartSeq = Math.max(...healthy.map((c) => c.lastSeq), startCursor);
  for (const c of healthy) {
    c.liveSeqs = [];
    c.latencies = [];
    c.broadcastLatencies = [];
    c.arrivalsBySeq = new Map();
    c.duplicates = 0;
    c.outOfOrder = 0;
  }

  // Wait observation duration
  await sleep(DURATION_MS);

  // Gather common observation window across all healthy clients
  const endSnap = await (await fetch(`${API_BASE_URL}/api/matches/demo`)).json();
  const windowEndSeq = endSnap.match.lastSeq;

  // Wait briefly (500ms) for any in-flight delivery created right at windowEndSeq
  await sleep(500);

  const expectedSeqs = [];
  for (let s = windowStartSeq + 1; s <= windowEndSeq; s++) {
    expectedSeqs.push(s);
  }

  let actualDeliveries = 0;
  let missingCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  const allLatencies = [];
  const allBroadcastLatencies = [];
  const fanoutSpreads = [];

  for (const seq of expectedSeqs) {
    const seqArrivals = [];
    for (const c of healthy) {
      const ts = c.arrivalsBySeq.get(seq);
      if (ts !== undefined) seqArrivals.push(ts);
    }
    if (seqArrivals.length >= 2) {
      seqArrivals.sort((a, b) => a - b);
      fanoutSpreads.push(seqArrivals[seqArrivals.length - 1] - seqArrivals[0]);
    }
  }

  for (const c of healthy) {
    const gotSet = new Set(c.liveSeqs);
    for (const seq of expectedSeqs) {
      if (gotSet.has(seq)) actualDeliveries += 1;
      else missingCount += 1;
    }
    duplicateCount += c.duplicates;
    outOfOrderCount += c.outOfOrder;
    allLatencies.push(...c.latencies);
    allBroadcastLatencies.push(...c.broadcastLatencies);
  }

  // Compute simulator inter-delivery intervals from REST replay over the same window
  const replay = await (
    await fetch(`${API_BASE_URL}/api/matches/demo/balls?since=${windowStartSeq}`)
  ).json();
  const windowBalls = replay.balls.filter((b) => b.seq <= windowEndSeq);
  const simIntervals = [];
  for (let i = 1; i < windowBalls.length; i++) {
    simIntervals.push(
      new Date(windowBalls[i].timestamp).getTime() -
        new Date(windowBalls[i - 1].timestamp).getTime()
    );
  }

  const endToEndSummary = summarize(allLatencies);
  const broadcastSummary = summarize(allBroadcastLatencies);
  const spreadSummary = summarize(fanoutSpreads);

  const report = {
    connected: healthy.length,
    failed: failedCount,
    windowStartSeq,
    windowEndSeq,
    uniqueLiveBalls: expectedSeqs.length,
    expectedFanDeliveries: healthy.length * expectedSeqs.length,
    actualFanDeliveries: actualDeliveries,
    missing: missingCount,
    duplicates: duplicateCount,
    outOfOrder: outOfOrderCount,
    clockSync,
    endToEndLatencyMs: endToEndSummary,
    postCommitBroadcastLatencyMs: {
      available: allBroadcastLatencies.length > 0,
      ...broadcastSummary,
    },
    fanoutSpreadMs: {
      avg: spreadSummary.avg,
      p50: spreadSummary.p50,
      p95: spreadSummary.p95,
      max: spreadSummary.max,
    },
    simulatorIntervalsMs: {
      avg: simIntervals.length
        ? Math.round(simIntervals.reduce((a, b) => a + b, 0) / simIntervals.length)
        : 0,
      min: simIntervals.length ? Math.min(...simIntervals) : 0,
      max: simIntervals.length ? Math.max(...simIntervals) : 0,
      over3000ms: simIntervals.filter((ms) => ms > 3000).length,
    },
    loadScriptMemoryMB: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
  };

  console.log('STEADY_LOAD_REPORT:', JSON.stringify(report, null, 2));
  await closeClients(healthy);
  return report;
}

async function runReconnectStormTest() {
  console.log(`\n=== Concurrent Reconnect Storm (${CLIENT_COUNT} clients, disconnect ${RECONNECT_SUBSET}) ===`);
  const snap = await (await fetch(`${API_BASE_URL}/api/matches/demo`)).json();
  const startCursor = snap.match.lastSeq;

  const initialResults = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, i) => connectClient(i + 1, startCursor))
  );
  const allClients = initialResults.filter((r) => r.ok).map((r) => r.state);
  const stayed = allClients.slice(RECONNECT_SUBSET);
  const dropping = allClients.slice(0, RECONNECT_SUBSET);

  // Wait for 1 live ball across everyone first
  await sleep(3200);
  const dropCursors = dropping.map((c) => ({ id: c.id, cursor: c.lastSeq }));

  // Disconnect subset
  await closeClients(dropping);

  // Let simulator produce ~4 missed deliveries while subset is offline
  await sleep(11000);

  // Reconnect subset using each client's last applied seq
  const cursorById = new Map(dropCursors.map((d) => [d.id, d.cursor]));
  const reconnectResults = await Promise.all(
    dropCursors.map((d) => connectClient(d.id, d.cursor))
  );
  const reconnected = reconnectResults.filter((r) => r.ok).map((r) => r.state);

  // Continue live broadcasting for 2 more balls
  await sleep(6000);

  const endSnap = await (await fetch(`${API_BASE_URL}/api/matches/demo`)).json();
  const endSeq = endSnap.match.lastSeq;
  // Allow any in-flight delivery committed right as endSnap was read to arrive
  await sleep(500);

  // Verify every reconnected client has COMPLETE ordered recovery (cursor+1 .. endSeq)
  let reconnectMissing = 0;
  let reconnectDupes = 0;
  let reconnectOutOfOrder = 0;
  let replayedBallsTotal = 0;
  for (const c of reconnected) {
    const startSeq = cursorById.get(c.id);
    for (let s = startSeq + 1; s <= endSeq; s++) {
      if (!c.seen.has(s)) reconnectMissing += 1;
    }
    reconnectDupes += c.duplicates;
    reconnectOutOfOrder += c.outOfOrder;
    replayedBallsTotal += c.replayedSeqs.length;
  }

  // Verify remaining 38 clients stayed uninterrupted
  let stayedMissing = 0;
  let stayedDupes = 0;
  let stayedOutOfOrder = 0;
  for (const c of stayed) {
    for (let s = startCursor + 1; s <= endSeq; s++) {
      if (!c.seen.has(s)) stayedMissing += 1;
    }
    stayedDupes += c.duplicates;
    stayedOutOfOrder += c.outOfOrder;
  }

  const report = {
    totalClients: allClients.length,
    stayedConnected: stayed.length,
    reconnectedCount: reconnected.length,
    reconnectFailed: reconnectResults.length - reconnected.length,
    startSeq: startCursor,
    endSeq,
    replayedBallsTotal,
    avgReplayedPerClient: reconnected.length
      ? Math.round((replayedBallsTotal / reconnected.length) * 100) / 100
      : 0,
    reconnectMissing,
    reconnectDuplicates: reconnectDupes,
    reconnectOutOfOrder,
    stayedMissing,
    stayedDuplicates: stayedDupes,
    stayedOutOfOrder,
  };

  console.log('RECONNECT_STORM_REPORT:', JSON.stringify(report, null, 2));
  await closeClients([...stayed, ...reconnected]);
  return report;
}

async function main() {
  const steady = await runSteadyLoadTest();
  const storm = await runReconnectStormTest();

  if (
    steady.failed > 0 ||
    steady.missing > 0 ||
    steady.duplicates > 0 ||
    steady.outOfOrder > 0 ||
    storm.reconnectFailed > 0 ||
    storm.reconnectMissing > 0 ||
    storm.reconnectDuplicates > 0 ||
    storm.reconnectOutOfOrder > 0 ||
    storm.stayedMissing > 0 ||
    storm.stayedDuplicates > 0 ||
    storm.stayedOutOfOrder > 0
  ) {
    console.error('LOAD TEST DETECTED ISSUES — inspect report above.');
    process.exit(1);
  }
  console.log('\nALL LOAD & RECONNECT ASSERTIONS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
