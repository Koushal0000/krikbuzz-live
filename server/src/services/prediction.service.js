import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import {
  getPredictionWindow,
  scorePrediction,
  validatePredictionTarget,
} from '../cricket/predictionEngine.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { Prediction } from '../models/Prediction.js';
import { AppError } from '../utils/errors.js';
import { matchEventBus } from './matchEventBus.js';
import { supportsTransactions, withMatchLock } from './matchSync.js';

export function serializePrediction(doc) {
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(p._id),
    matchId: p.matchId,
    cycleId: p.cycleId,
    innings: p.innings,
    over: p.over,
    bucket: p.bucket,
    status: p.status,
    actualRuns: p.actualRuns ?? null,
    actualBucket: p.actualBucket ?? null,
    pointsAwarded: p.pointsAwarded ?? 0,
    voidReason: p.voidReason ?? null,
    settlementSeq: p.settlementSeq ?? null,
    settledAt: p.settledAt ? new Date(p.settledAt).toISOString() : null,
    createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
  };
}

/**
 * Computes authoritative, race-free prediction eligibility window for a match.
 */
export async function getMatchPredictionWindow(matchId) {
  const match = await Match.findOne({ matchId })
    .select(
      'matchId cycleId status innings wickets legalBalls currentOverLegalBalls currentOverWides currentOverNoBalls currentOverRuns currentOverExtraRuns'
    )
    .lean();

  if (!match) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }
  return getPredictionWindow(match);
}

/**
 * Submits a fan over prediction serialized against delivery simulation via
 * `withMatchLock(matchId)`. Uses MongoDB transactions on replica sets / Atlas.
 * Duplicate predictions are always rejected by the compound unique index.
 */
export async function createPrediction({
  userId,
  matchId,
  innings,
  over,
  bucket,
  cycleId = null,
}) {
  return withMatchLock(matchId, async () => {
    const useTx = await supportsTransactions();
    const env = getEnv();

    let created = null;
    let window = null;

    const executeSubmission = async (session) => {
      const query = Match.findOne({ matchId });
      if (session) query.session(session);
      const matchDoc = await query;

      if (!matchDoc) {
        throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
      }

      const validation = validatePredictionTarget(matchDoc, {
        innings,
        over,
        cycleId,
      });
      if (!validation.ok) {
        throw new AppError(validation.message, validation.status, validation.code);
      }

      window = validation.window;

      try {
        const docs = await Prediction.create(
          [
            {
              userId: new mongoose.Types.ObjectId(userId),
              matchId,
              cycleId: matchDoc.cycleId,
              innings,
              over,
              bucket,
              status: 'pending',
              pointsAwarded: 0,
            },
          ],
          session ? { session } : {}
        );
        created = docs[0];
      } catch (err) {
        if (err?.code === 11000) {
          throw new AppError(
            `You have already submitted a prediction for Innings ${innings}, Over ${over}.`,
            409,
            'DUPLICATE_PREDICTION'
          );
        }
        throw err;
      }
    };

    if (useTx) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await executeSubmission(session);
        });
      } finally {
        await session.endSession();
      }
    } else {
      if (env.NODE_ENV === 'production') {
        throw new Error(
          'MongoDB replica set (or MongoDB Atlas) is required in production for transactional prediction submission.'
        );
      }
      await executeSubmission(null);
    }

    return {
      prediction: serializePrediction(created),
      window,
    };
  });
}

/**
 * Idempotently settles every `pending` prediction for a completed over.
 * Uses conditional `{ _id, status: 'pending' }` transitions so repeated
 * invocations can NEVER award points twice.
 */
export async function settleCompletedOver({
  matchId,
  cycleId,
  innings,
  over,
  actualRuns,
  settlementSeq,
  session = null,
}) {
  const findQuery = Prediction.find({
    matchId,
    cycleId,
    innings,
    over,
    status: 'pending',
  });
  if (session) findQuery.session(session);
  const pendingDocs = await findQuery;

  if (pendingDocs.length === 0) {
    return { settledCount: 0, actualRuns, actualBucket: null };
  }

  const now = new Date();
  let actualBucket = null;
  const ops = [];

  for (const doc of pendingDocs) {
    const scored = scorePrediction(doc.bucket, actualRuns);
    actualBucket = scored.actualBucket;
    ops.push({
      updateOne: {
        filter: { _id: doc._id, status: 'pending' },
        update: {
          $set: {
            status: 'settled',
            actualRuns: scored.actualRuns,
            actualBucket: scored.actualBucket,
            pointsAwarded: scored.pointsAwarded,
            settlementSeq,
            settledAt: now,
          },
        },
      },
    });
  }

  // Single atomic bulkWrite preserves exact conditional idempotency (`status: 'pending'`)
  // and transaction session propagation while collapsing N sequential round trips to 1.
  const bulkResult = await Prediction.bulkWrite(ops, {
    ordered: true,
    ...(session ? { session } : {}),
  });

  return {
    settledCount: bulkResult?.modifiedCount || 0,
    actualRuns: Math.floor(actualRuns),
    actualBucket,
  };
}

/**
 * Voids all remaining `pending` predictions for an ended innings (incomplete
 * final over or unstarted future over in that innings). Prevents permanently
 * stuck pending predictions without altering cricket rules.
 */
export async function voidRemainingInningsPredictions({
  matchId,
  cycleId,
  innings,
  settlementSeq,
  voidReason = 'innings_ended_early',
  session = null,
}) {
  const result = await Prediction.updateMany(
    {
      matchId,
      cycleId,
      innings,
      status: 'pending',
    },
    {
      $set: {
        status: 'void',
        pointsAwarded: 0,
        voidReason,
        settlementSeq,
        settledAt: new Date(),
      },
    },
    session ? { session } : {}
  );

  return { voidedCount: result.modifiedCount || 0 };
}

/**
 * Derives the live leaderboard directly from settled `Prediction` records
 * (single source of truth — zero risk of drifted duplicate point totals).
 *
 * Strictly projects only public `name` from `users`; NEVER exposes `email`,
 * `passwordHash`, `role`, or JWT metadata.
 *
 * Deterministic tie-breaking:
 *   1. totalPoints DESC
 *   2. exactPredictions DESC
 *   3. accuracy DESC (exactPredictions / totalPredictions)
 *   4. lastSettledAt ASC (earlier achiever wins tie)
 *   5. displayName ASC
 */
export async function getLeaderboard({
  matchId,
  scope = 'all',
  limit = 50,
}) {
  const matchDoc = await Match.findOne({ matchId }).select('matchId cycleId').lean();
  if (!matchDoc) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const filter = {
    matchId,
    status: 'settled',
  };
  if (scope === 'cycle') {
    filter.cycleId = matchDoc.cycleId;
  }

  const grouped = await Prediction.aggregate([
    { $match: filter },
    {
      $group: {
        _id: '$userId',
        totalPoints: { $sum: '$pointsAwarded' },
        totalPredictions: { $sum: 1 },
        exactPredictions: {
          $sum: { $cond: [{ $eq: ['$pointsAwarded', 10] }, 1, 0] },
        },
        adjacentPredictions: {
          $sum: { $cond: [{ $eq: ['$pointsAwarded', 3] }, 1, 0] },
        },
        lastSettledAt: { $max: '$settledAt' },
      },
    },
    {
      $addFields: {
        accuracyRatio: {
          $cond: [
            { $gt: ['$totalPredictions', 0] },
            { $divide: ['$exactPredictions', '$totalPredictions'] },
            0,
          ],
        },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user',
        pipeline: [{ $project: { name: 1 } }],
      },
    },
    {
      $addFields: {
        displayName: {
          $ifNull: [{ $arrayElemAt: ['$user.name', 0] }, 'Cricket Fan'],
        },
      },
    },
    {
      $sort: {
        totalPoints: -1,
        exactPredictions: -1,
        accuracyRatio: -1,
        lastSettledAt: 1,
        displayName: 1,
        _id: 1,
      },
    },
    {
      $facet: {
        total: [{ $count: 'count' }],
        rows: [{ $limit: limit }],
      },
    },
  ]);

  const totalParticipants = grouped[0]?.total?.[0]?.count || 0;
  const rows = grouped[0]?.rows || [];

  const leaderboard = rows.map((row, idx) => ({
    rank: idx + 1,
    userId: String(row._id),
    displayName: row.displayName,
    totalPoints: row.totalPoints,
    totalPredictions: row.totalPredictions,
    exactPredictions: row.exactPredictions,
    adjacentPredictions: row.adjacentPredictions,
    accuracy: Math.round(row.accuracyRatio * 1000) / 10, // Percentage (e.g. 66.7)
  }));

  return {
    matchId,
    scope,
    cycleId: scope === 'cycle' ? matchDoc.cycleId : null,
    activeCycleId: matchDoc.cycleId,
    limit,
    totalParticipants,
    leaderboard,
  };
}

/**
 * Returns the authenticated fan's authoritative prediction state:
 * current open/locked window, prediction for the active/upcoming over,
 * personal aggregate stats, and recent history (bounded at 30).
 */
export async function getUserPredictionState({ userId, matchId, historyLimit = 30 }) {
  const matchDoc = await Match.findOne({ matchId })
    .select(
      'matchId cycleId status innings wickets legalBalls currentOverLegalBalls currentOverWides currentOverNoBalls currentOverRuns currentOverExtraRuns'
    )
    .lean();

  if (!matchDoc) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const window = getPredictionWindow(matchDoc);
  const userObjId = new mongoose.Types.ObjectId(userId);

  const [recentDocs, statsAgg, activeOverPreds] = await Promise.all([
    Prediction.find({ userId: userObjId, matchId })
      .sort({ createdAt: -1 })
      .limit(historyLimit)
      .lean(),
    Prediction.aggregate([
      { $match: { userId: userObjId, matchId } },
      {
        $group: {
          _id: null,
          totalSubmitted: { $sum: 1 },
          settledCount: { $sum: { $cond: [{ $eq: ['$status', 'settled'] }, 1, 0] } },
          pendingCount: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          voidCount: { $sum: { $cond: [{ $eq: ['$status', 'void'] }, 1, 0] } },
          totalPoints: {
            $sum: { $cond: [{ $eq: ['$status', 'settled'] }, '$pointsAwarded', 0] },
          },
          exactPredictions: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$status', 'settled'] },
                    { $eq: ['$pointsAwarded', 10] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          adjacentPredictions: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$status', 'settled'] },
                    { $eq: ['$pointsAwarded', 3] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Prediction.find({
      userId: userObjId,
      matchId,
      cycleId: matchDoc.cycleId,
      innings: matchDoc.innings,
      over: {
        $in: [window.eligibleOver, window.lockedOver].filter(
          (v) => typeof v === 'number'
        ),
      },
    }).lean(),
  ]);

  const rawStats = statsAgg[0] || {
    totalSubmitted: 0,
    settledCount: 0,
    pendingCount: 0,
    voidCount: 0,
    totalPoints: 0,
    exactPredictions: 0,
    adjacentPredictions: 0,
  };

  const accuracy =
    rawStats.settledCount > 0
      ? Math.round((rawStats.exactPredictions / rawStats.settledCount) * 1000) / 10
      : 0;

  const eligiblePrediction =
    window.eligibleOver !== null
      ? activeOverPreds.find((p) => p.over === window.eligibleOver) || null
      : null;

  const lockedPrediction =
    window.lockedOver !== null
      ? activeOverPreds.find((p) => p.over === window.lockedOver) || null
      : null;

  return {
    window,
    currentPrediction: eligiblePrediction ? serializePrediction(eligiblePrediction) : null,
    lockedPrediction: lockedPrediction ? serializePrediction(lockedPrediction) : null,
    stats: {
      totalPoints: rawStats.totalPoints,
      totalSubmitted: rawStats.totalSubmitted,
      settledCount: rawStats.settledCount,
      pendingCount: rawStats.pendingCount,
      voidCount: rawStats.voidCount,
      exactPredictions: rawStats.exactPredictions,
      adjacentPredictions: rawStats.adjacentPredictions,
      accuracy,
    },
    history: recentDocs.map(serializePrediction),
  };
}

/**
 * Crash / restart recovery for unsettled predictions:
 * Scans every `pending` prediction for `matchId`.
 *   - If 6 legal balls are already persisted in `Ball` for that exact
 *     `(matchId, cycleId, innings, overIndex = over - 1)`, sums `totalRuns`
 *     (including wides & no-balls) and settles idempotently.
 *   - If the match has already moved past `(cycleId, innings)` and fewer than
 *     6 legal balls exist, voids the prediction with `voidReason: 'incomplete_over'`.
 */
export async function recoverUnsettledPredictions(matchId) {
  return withMatchLock(matchId, async () => {
    const matchDoc = await Match.findOne({ matchId })
      .select('matchId cycleId innings legalBalls lastSeq')
      .lean();
    if (!matchDoc) return { recoveredSettled: 0, recoveredVoided: 0 };

    const pending = await Prediction.find({ matchId, status: 'pending' }).lean();
    if (pending.length === 0) return { recoveredSettled: 0, recoveredVoided: 0 };

    // Group distinct (cycleId, innings, over) keys to minimize queries
    const groups = new Map();
    for (const p of pending) {
      const key = `${p.cycleId}|${p.innings}|${p.over}`;
      if (!groups.has(key)) {
        groups.set(key, { cycleId: p.cycleId, innings: p.innings, over: p.over });
      }
    }

    let recoveredSettled = 0;
    let recoveredVoided = 0;

    for (const group of groups.values()) {
      const overIndex = group.over - 1;
      const balls = await Ball.find({
        matchId,
        cycleId: group.cycleId,
        innings: group.innings,
        over: overIndex,
      })
        .select('legalBall totalRuns seq')
        .sort({ seq: 1 })
        .lean();

      const legalCount = balls.filter((b) => b.legalBall).length;
      const maxSeq = balls.length > 0 ? balls[balls.length - 1].seq : matchDoc.lastSeq;

      if (legalCount >= 6) {
        const totalRuns = balls.reduce((sum, b) => sum + (b.totalRuns || 0), 0);
        const res = await settleCompletedOver({
          matchId,
          cycleId: group.cycleId,
          innings: group.innings,
          over: group.over,
          actualRuns: totalRuns,
          settlementSeq: maxSeq,
        });
        recoveredSettled += res.settledCount;
        continue;
      }

      // Check whether the innings/cycle has already ended
      const pastCycle = group.cycleId !== matchDoc.cycleId;
      const pastInnings =
        group.cycleId === matchDoc.cycleId && group.innings < matchDoc.innings;
      const pastCurrentOver =
        group.cycleId === matchDoc.cycleId &&
        group.innings === matchDoc.innings &&
        group.over <= Math.floor(matchDoc.legalBalls / 6);

      if (pastCycle || pastInnings || pastCurrentOver) {
        const voidRes = await Prediction.updateMany(
          {
            matchId,
            cycleId: group.cycleId,
            innings: group.innings,
            over: group.over,
            status: 'pending',
          },
          {
            $set: {
              status: 'void',
              pointsAwarded: 0,
              voidReason: pastCurrentOver ? 'incomplete_over' : 'innings_ended_early',
              settlementSeq: maxSeq,
              settledAt: new Date(),
            },
          }
        );
        recoveredVoided += voidRes.modifiedCount || 0;
      }
    }

    if (recoveredSettled > 0 || recoveredVoided > 0) {
      const board = await getLeaderboard({ matchId, scope: 'all', limit: 20 });
      matchEventBus.publishRealtime(matchId, {
        type: 'leaderboard',
        matchId,
        scope: 'all',
        activeCycleId: board.activeCycleId,
        totalParticipants: board.totalParticipants,
        updatedAt: new Date().toISOString(),
        leaderboard: board.leaderboard,
      });
    }

    return { recoveredSettled, recoveredVoided };
  });
}

/**
 * Publishes post-commit aggregate settlement & live leaderboard events over WS.
 * Never exposes any individual fan's private prediction choice.
 */
export async function publishPostSettlementEvents({
  matchId,
  cycleId,
  innings,
  over,
  actualRuns,
  actualBucket,
  settledCount,
  voidedCount,
  settlementSeq,
  shouldBroadcastLeaderboard,
}) {
  if (settledCount > 0 || voidedCount > 0) {
    matchEventBus.publishRealtime(matchId, {
      type: 'prediction_settled',
      matchId,
      cycleId,
      innings,
      over: over ?? null,
      actualRuns: actualRuns ?? null,
      actualBucket: actualBucket ?? null,
      settledCount,
      voidedCount,
      settlementSeq,
    });
  }

  if (shouldBroadcastLeaderboard) {
    const board = await getLeaderboard({ matchId, scope: 'all', limit: 20 });
    matchEventBus.publishRealtime(matchId, {
      type: 'leaderboard',
      matchId,
      scope: 'all',
      activeCycleId: board.activeCycleId,
      totalParticipants: board.totalParticipants,
      updatedAt: new Date().toISOString(),
      leaderboard: board.leaderboard,
    });
  }
}
