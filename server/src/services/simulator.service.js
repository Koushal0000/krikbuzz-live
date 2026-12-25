import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { DEMO_MATCH_ID } from '../cricket/cricketConstants.js';
import { generateDeliveryOutcome } from '../cricket/deliveryGenerator.js';
import { getPredictionWindow } from '../cricket/predictionEngine.js';
import { applyDelivery } from '../cricket/scoringEngine.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { AppError } from '../utils/errors.js';
import {
  ensureDemoMatch,
  serializeBallEvent,
  serializeMatchSnapshot,
} from './match.service.js';
import { matchEventBus } from './matchEventBus.js';
import {
  resetTransactionSupportCache,
  supportsTransactions,
  withMatchLock,
} from './matchSync.js';
import { performance, recordDeliveryPerf } from './perfMetrics.js';
import {
  publishPostSettlementEvents,
  settleCompletedOver,
  voidRemainingInningsPredictions,
} from './prediction.service.js';

export { resetTransactionSupportCache };

let loggedStandaloneNotice = false;

function isPlainState(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const { _id, createdAt, updatedAt, ...state } = obj;
  void _id;
  void createdAt;
  void updatedAt;
  return state;
}

/**
 * Atomically generates, applies, and persists one delivery using a MongoDB
 * transaction. Emits the canonical ball event on `matchEventBus` ONLY after
 * the transaction commits cleanly.
 */
export async function simulateOneDelivery({
  matchId = DEMO_MATCH_ID,
  forcedOutcome = null,
  rng = Math.random,
  timestamp = new Date(),
  beforeCommitHook = null,
} = {}) {
  const entryStart = performance.now();

  return withMatchLock(matchId, async () => {
    const lockAcquiredAt = performance.now();
    const lockWaitMs = lockAcquiredAt - entryStart;

    const useTx = await supportsTransactions();
    const env = getEnv();

    let committedBall = null;
    let committedMatch = null;
    let transition = null;
    let prevWindow = null;
    let nextWindow = null;
    let scoringMs = 0;
    let settlementMs = 0;
    let txAttempts = 0;
    let txDurationMs = 0;
    let settlementInfo = {
      settledCount: 0,
      voidedCount: 0,
      actualRuns: null,
      actualBucket: null,
      cycleId: null,
      innings: null,
      over: null,
    };

    const runSettlementIfNeeded = async (applied, session) => {
      const sStart = performance.now();
      const info = {
        settledCount: 0,
        voidedCount: 0,
        actualRuns: null,
        actualBucket: null,
        cycleId: applied.ballEvent.cycleId,
        innings: applied.ballEvent.innings,
        over: null,
      };

      if (applied.ballEvent.overCompleted && applied.ballEvent.completedOver) {
        const comp = applied.ballEvent.completedOver;
        info.over = comp.overNumber;
        const settled = await settleCompletedOver({
          matchId,
          cycleId: comp.cycleId,
          innings: comp.innings,
          over: comp.overNumber,
          actualRuns: comp.runs,
          settlementSeq: applied.ballEvent.seq,
          session,
        });
        info.settledCount = settled.settledCount;
        info.actualRuns = settled.actualRuns;
        info.actualBucket = settled.actualBucket;
      }

      if (applied.ballEvent.inningsCompleted) {
        const voided = await voidRemainingInningsPredictions({
          matchId,
          cycleId: applied.ballEvent.cycleId,
          innings: applied.ballEvent.innings,
          settlementSeq: applied.ballEvent.seq,
          voidReason: 'innings_ended_early',
          session,
        });
        info.voidedCount = voided.voidedCount;
      }

      settlementMs += performance.now() - sStart;
      return info;
    };

    const txStart = performance.now();
    if (useTx) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          txAttempts += 1;
          // Match existence is validated authoritatively inside the transaction
          // (eliminates the redundant pre-transaction `Match.exists` round trip).
          const matchDoc = await Match.findOne({ matchId }).session(session);
          if (!matchDoc) {
            throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
          }

          const scoreStart = performance.now();
          const currentState = isPlainState(matchDoc);
          prevWindow = getPredictionWindow(currentState);
          const outcome = forcedOutcome || generateDeliveryOutcome(currentState, rng);
          const applied = applyDelivery(currentState, outcome, { timestamp });
          scoringMs += performance.now() - scoreStart;

          const [createdBall] = await Ball.create([applied.ballEvent], { session });

          if (typeof beforeCommitHook === 'function') {
            await beforeCommitHook({ session, ball: createdBall, nextState: applied.nextState });
          }

          const updatedMatch = await Match.findOneAndUpdate(
            { matchId, lastSeq: currentState.lastSeq },
            { $set: applied.nextState },
            { new: true, runValidators: true, session }
          );

          if (!updatedMatch) {
            throw new Error('Concurrent match update conflict detected during transaction.');
          }

          settlementInfo = await runSettlementIfNeeded(applied, session);
          committedBall = serializeBallEvent(createdBall);
          committedMatch = serializeMatchSnapshot(updatedMatch);
          nextWindow = getPredictionWindow(updatedMatch);
          transition = applied.transition;
        });
      } finally {
        txDurationMs = performance.now() - txStart;
        await session.endSession();
      }
    } else {
      // Production strictly requires a replica-set / MongoDB Atlas deployment
      // supporting multi-document transactions.
      if (env.NODE_ENV === 'production') {
        throw new Error(
          'MongoDB replica set (or MongoDB Atlas) is required in production for transactional ball persistence.'
        );
      }

      if (!loggedStandaloneNotice) {
        loggedStandaloneNotice = true;
        console.warn(
          '[simulator] Standalone local MongoDB detected (no replica set). Using optimistic update + compensating rollback for local development only. Switch to MongoDB Atlas or a replica set for full ACID transactions.'
        );
      }

      txAttempts = 1;
      const matchDoc = await Match.findOne({ matchId });
      if (!matchDoc) {
        throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
      }

      const scoreStart = performance.now();
      const currentState = isPlainState(matchDoc);
      prevWindow = getPredictionWindow(currentState);
      const outcome = forcedOutcome || generateDeliveryOutcome(currentState, rng);
      const applied = applyDelivery(currentState, outcome, { timestamp });
      scoringMs = performance.now() - scoreStart;

      const createdBall = await Ball.create(applied.ballEvent);
      try {
        if (typeof beforeCommitHook === 'function') {
          await beforeCommitHook({ session: null, ball: createdBall, nextState: applied.nextState });
        }

        const updatedMatch = await Match.findOneAndUpdate(
          { matchId, lastSeq: currentState.lastSeq },
          { $set: applied.nextState },
          { new: true, runValidators: true }
        );

        if (!updatedMatch) {
          throw new Error('Concurrent match update conflict detected.');
        }

        committedBall = serializeBallEvent(createdBall);
        committedMatch = serializeMatchSnapshot(updatedMatch);
        nextWindow = getPredictionWindow(updatedMatch);
        transition = applied.transition;
      } catch (err) {
        // Compensating rollback removes the inserted ball if match update fails
        await Ball.deleteOne({ matchId, seq: createdBall.seq }).catch(() => {});
        throw err;
      } finally {
        txDurationMs = performance.now() - txStart;
      }

      // On standalone local dev MongoDB, settle right after match update commits.
      // Startup `recoverUnsettledPredictions()` guarantees crash recovery.
      settlementInfo = await runSettlementIfNeeded(applied, null).catch((err) => {
        console.error(`[predictions] Post-commit settlement error for "${matchId}":`, err.message);
        return settlementInfo;
      });
    }

    // Side effects strictly AFTER persistence succeeds.
    // Attach honest post-commit `broadcastAt` strictly on the live WS event
    // without modifying immutable `ball.timestamp` or bloating MongoDB documents.
    const pubStart = performance.now();
    const liveEvent = { ...committedBall, broadcastAt: new Date().toISOString() };
    matchEventBus.publishBall(liveEvent);
    const publishMs = performance.now() - pubStart;

    recordDeliveryPerf({
      seq: committedBall.seq,
      lockWaitMs,
      scoringMs,
      txDurationMs,
      txRetries: Math.max(0, txAttempts - 1),
      settlementMs,
      publishMs,
      endToEndMs: performance.now() - entryStart,
    });

    // Emit non-ball prediction_window whenever eligibility changes
    const windowChanged =
      prevWindow?.open !== nextWindow?.open ||
      prevWindow?.eligibleOver !== nextWindow?.eligibleOver ||
      prevWindow?.eligibleInnings !== nextWindow?.eligibleInnings ||
      prevWindow?.lockedOver !== nextWindow?.lockedOver ||
      prevWindow?.cycleId !== nextWindow?.cycleId;

    if (windowChanged && nextWindow) {
      matchEventBus.publishRealtime(matchId, {
        type: 'prediction_window',
        matchId,
        cycleId: nextWindow.cycleId,
        window: nextWindow,
      });
    }

    // Emit aggregate settlement summary & updated leaderboard strictly post-commit
    if (settlementInfo.settledCount > 0 || settlementInfo.voidedCount > 0) {
      await publishPostSettlementEvents({
        matchId,
        cycleId: settlementInfo.cycleId,
        innings: settlementInfo.innings,
        over: settlementInfo.over,
        actualRuns: settlementInfo.actualRuns,
        actualBucket: settlementInfo.actualBucket,
        settledCount: settlementInfo.settledCount,
        voidedCount: settlementInfo.voidedCount,
        settlementSeq: committedBall.seq,
        shouldBroadcastLeaderboard: settlementInfo.settledCount > 0,
      }).catch((err) => {
        console.error(`[predictions] Failed to publish settlement event:`, err.message);
      });
    }

    return {
      ball: committedBall,
      match: committedMatch,
      transition,
    };
  });
}

/**
 * Controlled drift-compensated background simulator using recursive `setTimeout`
 * (never an uncontrolled overlapping `setInterval`).
 */
export class MatchSimulator {
  constructor({ matchId = DEMO_MATCH_ID, intervalMs = 2500, rng = Math.random } = {}) {
    this.matchId = matchId;
    this.intervalMs = intervalMs;
    this.rng = rng;
    this.running = false;
    this.timerId = null;
    this.inFlightPromise = null;
    this.lastDeliveryAt = null;
    this.recentIntervalsMs = [];
    this.consecutiveErrors = 0;
  }

  isRunning() {
    return this.running;
  }

  getTimingStats() {
    const samples = [...this.recentIntervalsMs];
    if (samples.length === 0) {
      return { count: 0, avgMs: 0, maxMs: 0, minMs: 0, samples };
    }
    const sum = samples.reduce((a, b) => a + b, 0);
    return {
      count: samples.length,
      avgMs: Math.round(sum / samples.length),
      maxMs: Math.max(...samples),
      minMs: Math.min(...samples),
      samples,
    };
  }

  async start() {
    if (this.running) {
      return;
    }

    await ensureDemoMatch(this.matchId);
    this.running = true;
    this.lastDeliveryAt = null;
    this.recentIntervalsMs = [];
    this.consecutiveErrors = 0;
    this._scheduleNext(this.intervalMs);
  }

  _scheduleNext(delayMs) {
    if (!this.running) return;
    this.timerId = setTimeout(() => {
      this._runTick();
    }, delayMs);
    this.timerId.unref?.();
  }

  async _runTick() {
    if (!this.running) return;
    const tickStart = Date.now();

    this.inFlightPromise = (async () => {
      try {
        await simulateOneDelivery({
          matchId: this.matchId,
          rng: this.rng,
        });

        const completedAt = Date.now();
        if (this.lastDeliveryAt !== null) {
          this.recentIntervalsMs.push(completedAt - this.lastDeliveryAt);
          if (this.recentIntervalsMs.length > 50) {
            this.recentIntervalsMs.shift();
          }
        }
        this.lastDeliveryAt = completedAt;
        this.consecutiveErrors = 0;
      } catch (err) {
        this.consecutiveErrors += 1;
        console.error(
          `[simulator] Tick error for match "${this.matchId}" (#${this.consecutiveErrors}):`,
          err.message
        );
      } finally {
        this.inFlightPromise = null;
      }
    })();

    await this.inFlightPromise;

    if (!this.running) return;

    const elapsed = Date.now() - tickStart;
    // Apply capped exponential backoff only on consecutive DB errors; during
    // healthy operation compensate for processing time to keep cadence < 3s.
    const nextDelay =
      this.consecutiveErrors > 0
        ? Math.min(10000, this.intervalMs * Math.min(4, this.consecutiveErrors))
        : Math.max(20, this.intervalMs - elapsed);

    this._scheduleNext(nextDelay);
  }

  async stop() {
    this.running = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.inFlightPromise) {
      await this.inFlightPromise;
    }
  }
}
