import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const MAX_SAMPLES = 200;
const SLOW_DELIVERY_MS = 1000;
const LOG_EVERY_N_DELIVERIES = 25;

let eventLoopHistogram = null;
try {
  eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
  eventLoopHistogram.enable();
} catch {
  eventLoopHistogram = null;
}

const windows = {
  lockWaitMs: [],
  scoringMs: [],
  txDurationMs: [],
  settlementMs: [],
  publishMs: [],
  fanoutMs: [],
  endToEndMs: [],
};

let totalDeliveries = 0;
let totalTxRetries = 0;

function pushSample(arr, value) {
  if (!Number.isFinite(value) || value < 0) return;
  arr.push(Math.round(value * 100) / 100);
  if (arr.length > MAX_SAMPLES) {
    arr.shift();
  }
}

function summarize(arr) {
  if (arr.length === 0) {
    return { count: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p) => {
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[idx];
  };
  return {
    count: sorted.length,
    avg: Math.round((sum / sorted.length) * 100) / 100,
    p50: pct(50),
    p95: pct(95),
    p99: pct(99),
    max: sorted[sorted.length - 1],
  };
}

export function getEventLoopDelayStats() {
  if (!eventLoopHistogram) {
    return { available: false, meanMs: 0, p95Ms: 0, maxMs: 0 };
  }
  const toMs = (ns) => Math.round((ns / 1e6) * 100) / 100;
  return {
    available: true,
    meanMs: toMs(eventLoopHistogram.mean),
    p95Ms: toMs(eventLoopHistogram.percentile(95)),
    maxMs: toMs(eventLoopHistogram.max),
  };
}

export function recordFanoutPerf(durationMs) {
  pushSample(windows.fanoutMs, durationMs);
}

/**
 * Records per-delivery monotonic timings without DB writes or excessive logging.
 * Logs a compact summary only every 25th delivery or when a delivery exceeds 1,000 ms.
 */
export function recordDeliveryPerf({
  seq,
  lockWaitMs,
  scoringMs,
  txDurationMs,
  txRetries = 0,
  settlementMs = 0,
  publishMs = 0,
  endToEndMs,
}) {
  totalDeliveries += 1;
  totalTxRetries += Math.max(0, txRetries);

  pushSample(windows.lockWaitMs, lockWaitMs);
  pushSample(windows.scoringMs, scoringMs);
  pushSample(windows.txDurationMs, txDurationMs);
  pushSample(windows.settlementMs, settlementMs);
  pushSample(windows.publishMs, publishMs);
  pushSample(windows.endToEndMs, endToEndMs);

  const isSlow = endToEndMs > SLOW_DELIVERY_MS;
  const shouldLog =
    process.env.NODE_ENV !== 'test' &&
    (isSlow || totalDeliveries % LOG_EVERY_N_DELIVERIES === 0);

  if (shouldLog) {
    const lag = getEventLoopDelayStats();
    const level = isSlow ? 'warn' : 'log';
    console[level](
      '[perf]',
      JSON.stringify({
        seq,
        lockWaitMs: Math.round(lockWaitMs * 10) / 10,
        scoringMs: Math.round(scoringMs * 10) / 10,
        txDurationMs: Math.round(txDurationMs * 10) / 10,
        txRetries,
        settlementMs: Math.round(settlementMs * 10) / 10,
        publishMs: Math.round(publishMs * 10) / 10,
        endToEndMs: Math.round(endToEndMs * 10) / 10,
        eventLoopP95Ms: lag.p95Ms,
        eventLoopMaxMs: lag.maxMs,
      })
    );
  }
}

export function getPerfSummary() {
  return {
    totalDeliveries,
    totalTxRetries,
    lockWaitMs: summarize(windows.lockWaitMs),
    scoringMs: summarize(windows.scoringMs),
    txDurationMs: summarize(windows.txDurationMs),
    settlementMs: summarize(windows.settlementMs),
    publishMs: summarize(windows.publishMs),
    fanoutMs: summarize(windows.fanoutMs),
    endToEndMs: summarize(windows.endToEndMs),
    eventLoopDelay: getEventLoopDelayStats(),
  };
}

export function resetPerfMetrics() {
  totalDeliveries = 0;
  totalTxRetries = 0;
  for (const key of Object.keys(windows)) {
    windows[key] = [];
  }
  if (eventLoopHistogram) {
    eventLoopHistogram.reset();
  }
}

export { performance };
