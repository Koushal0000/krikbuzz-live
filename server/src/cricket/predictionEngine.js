/**
 * Pure, deterministic over-prediction scoring and eligibility engine.
 * Zero imports from Express, Mongoose, React, or any AI service.
 *
 * Over numbering convention (single source of truth):
 *   Public over numbers are 1-based (`1` .. `20`), matching `completedOver.overNumber`
 *   in `scoringEngine.js` and standard cricket broadcast notation.
 *   For example, Over 7 covers deliveries 6.1 through 6.6 (`legalBalls` 36 -> 42).
 */

export const PREDICTION_BUCKETS = Object.freeze(['0-5', '6-10', '11+']);
export const MAX_OVERS_PER_INNINGS = 20;

export const PREDICTION_POINTS = Object.freeze({
  EXACT: 10,
  ADJACENT: 3,
  MISS: 0,
});

const BUCKET_INDEX = Object.freeze({
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
});

/**
 * Maps total runs scored in a completed over (including wides and no-balls)
 * into its authoritative prediction bucket.
 */
export function getBucketForRuns(totalRuns) {
  if (typeof totalRuns !== 'number' || !Number.isFinite(totalRuns) || totalRuns < 0) {
    throw new Error(`Invalid over runs total: ${totalRuns}`);
  }
  const runs = Math.floor(totalRuns);
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Deterministic scoring for all 9 prediction-vs-actual bucket combinations:
 *   - Exact match: 10 points
 *   - Adjacent bucket: 3 points ("0-5"<->"6-10", "6-10"<->"11+")
 *   - Non-adjacent ("0-5"<->"11+"): 0 points
 */
export function scorePrediction(predictedBucket, actualRuns) {
  const predictedIdx = BUCKET_INDEX[predictedBucket];
  if (predictedIdx === undefined) {
    throw new Error(`Invalid predicted bucket: ${predictedBucket}`);
  }
  const actualBucket = getBucketForRuns(actualRuns);
  const actualIdx = BUCKET_INDEX[actualBucket];
  const diff = Math.abs(predictedIdx - actualIdx);

  const pointsAwarded =
    diff === 0
      ? PREDICTION_POINTS.EXACT
      : diff === 1
      ? PREDICTION_POINTS.ADJACENT
      : PREDICTION_POINTS.MISS;

  return {
    actualRuns: Math.floor(actualRuns),
    actualBucket,
    pointsAwarded,
    outcome: diff === 0 ? 'exact' : diff === 1 ? 'adjacent' : 'miss',
  };
}

/**
 * Determines whether the current over has received ANY delivery —
 * strictly including wides and no-balls (which leave legalBalls at 0).
 */
export function hasCurrentOverStarted(matchState) {
  if (!matchState) return false;
  return (
    (matchState.currentOverLegalBalls || 0) > 0 ||
    (matchState.currentOverWides || 0) > 0 ||
    (matchState.currentOverNoBalls || 0) > 0 ||
    (matchState.currentOverRuns || 0) > 0 ||
    (matchState.currentOverExtraRuns || 0) > 0
  );
}

/**
 * Computes the server-authoritative prediction eligibility window from `Match` state.
 *
 * Rules:
 *   - Before the first delivery of over N (including wides/no-balls): over N is OPEN.
 *   - Once ANY delivery of over N commits: over N is LOCKED, and over N+1 opens
 *     (provided N+1 <= 20).
 *   - While the 20th over is in progress, no upcoming over exists in this innings.
 */
export function getPredictionWindow(matchState) {
  if (!matchState || matchState.status === 'completed') {
    return {
      open: false,
      matchId: matchState?.matchId ?? null,
      cycleId: matchState?.cycleId ?? null,
      innings: matchState?.innings ?? null,
      currentOverNumber: null,
      currentOverHasStarted: false,
      eligibleInnings: null,
      eligibleOver: null,
      lockedOver: null,
      reason: 'MATCH_NOT_ACTIVE',
    };
  }

  const legalBalls = Math.max(0, Number(matchState.legalBalls) || 0);
  const completedOvers = Math.floor(legalBalls / 6);
  const currentOverNumber = Math.min(MAX_OVERS_PER_INNINGS, completedOvers + 1);
  const overStarted = hasCurrentOverStarted(matchState);

  if (completedOvers >= MAX_OVERS_PER_INNINGS || (matchState.wickets || 0) >= 10) {
    return {
      open: false,
      matchId: matchState.matchId,
      cycleId: matchState.cycleId,
      innings: matchState.innings,
      currentOverNumber,
      currentOverHasStarted: overStarted,
      eligibleInnings: null,
      eligibleOver: null,
      lockedOver: currentOverNumber,
      reason: 'INNINGS_COMPLETE',
    };
  }

  if (!overStarted) {
    return {
      open: true,
      matchId: matchState.matchId,
      cycleId: matchState.cycleId,
      innings: matchState.innings,
      currentOverNumber,
      currentOverHasStarted: false,
      eligibleInnings: matchState.innings,
      eligibleOver: currentOverNumber,
      lockedOver: currentOverNumber > 1 ? currentOverNumber - 1 : null,
      reason: currentOverNumber === 1 ? 'OPENING_OVER_OPEN' : 'NEXT_OVER_OPEN',
    };
  }

  const nextOver = currentOverNumber + 1;
  if (nextOver > MAX_OVERS_PER_INNINGS) {
    return {
      open: false,
      matchId: matchState.matchId,
      cycleId: matchState.cycleId,
      innings: matchState.innings,
      currentOverNumber,
      currentOverHasStarted: true,
      eligibleInnings: null,
      eligibleOver: null,
      lockedOver: currentOverNumber,
      reason: 'FINAL_OVER_IN_PROGRESS',
    };
  }

  return {
    open: true,
    matchId: matchState.matchId,
    cycleId: matchState.cycleId,
    innings: matchState.innings,
    currentOverNumber,
    currentOverHasStarted: true,
    eligibleInnings: matchState.innings,
    eligibleOver: nextOver,
    lockedOver: currentOverNumber,
    reason: 'NEXT_OVER_OPEN',
  };
}

/**
 * Validates whether a requested `{ innings, over, cycleId? }` is eligible to
 * accept a prediction under the authoritative `Match` state.
 */
export function validatePredictionTarget(
  matchState,
  { innings, over, cycleId = null }
) {
  if (cycleId !== null && cycleId !== undefined && cycleId !== matchState.cycleId) {
    return {
      ok: false,
      status: 409,
      code: 'STALE_CYCLE',
      message: `Match cycle changed. Expected cycle "${cycleId}", active cycle is "${matchState.cycleId}".`,
    };
  }

  if (innings !== 1 && innings !== 2) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_INNINGS',
      message: 'Innings must be 1 or 2.',
    };
  }

  if (!Number.isInteger(over) || over < 1 || over > MAX_OVERS_PER_INNINGS) {
    return {
      ok: false,
      status: 400,
      code: 'OVER_OUT_OF_RANGE',
      message: `Over must be an integer between 1 and ${MAX_OVERS_PER_INNINGS}.`,
    };
  }

  if (innings < matchState.innings) {
    return {
      ok: false,
      status: 409,
      code: 'INNINGS_ENDED',
      message: `Innings ${innings} has already ended.`,
    };
  }

  if (innings > matchState.innings) {
    return {
      ok: false,
      status: 409,
      code: 'INNINGS_NOT_STARTED',
      message: `Innings ${innings} has not started yet.`,
    };
  }

  const window = getPredictionWindow(matchState);

  if (over < window.currentOverNumber) {
    return {
      ok: false,
      status: 409,
      code: 'OVER_COMPLETED',
      message: `Over ${over} has already been completed.`,
    };
  }

  if (over === window.currentOverNumber && window.currentOverHasStarted) {
    return {
      ok: false,
      status: 409,
      code: 'OVER_LOCKED',
      message: `Predictions for Over ${over} are locked because the over has already started.`,
    };
  }

  if (!window.open) {
    return {
      ok: false,
      status: 409,
      code: 'NO_OPEN_WINDOW',
      message: 'No upcoming over is currently open for predictions in this innings.',
    };
  }

  if (over > window.eligibleOver) {
    return {
      ok: false,
      status: 409,
      code: 'OVER_NOT_YET_OPEN',
      message: `Only Over ${window.eligibleOver} is currently open for predictions.`,
    };
  }

  return { ok: true, window };
}
