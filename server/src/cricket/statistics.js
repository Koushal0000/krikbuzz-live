import { BALLS_PER_OVER, MAX_LEGAL_BALLS } from './cricketConstants.js';

/**
 * Formats integer legal deliveries as standard cricket overs string (e.g. 22 -> "3.4").
 * Never stores or calculates overs as floating-point decimals.
 */
export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, Math.floor(Number(legalBalls) || 0));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const remainingBalls = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${remainingBalls}`;
}

/**
 * Exact unrounded run rate: (totalRuns * 6) / legalBalls.
 * Round only for presentation.
 */
export function calculateRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) {
    return 0;
  }
  return (totalRuns * BALLS_PER_OVER) / legalBalls;
}

export function calculateRequiredRunRate(
  target,
  totalRuns,
  legalBalls,
  maxLegalBalls = MAX_LEGAL_BALLS
) {
  if (target === null || target === undefined) {
    return null;
  }
  const runsNeeded = Math.max(0, target - totalRuns);
  if (runsNeeded === 0) {
    return 0;
  }
  const ballsRemaining = Math.max(0, maxLegalBalls - legalBalls);
  if (ballsRemaining === 0) {
    return null;
  }
  return (runsNeeded * BALLS_PER_OVER) / ballsRemaining;
}

export function calculateProjectedTotal(
  totalRuns,
  legalBalls,
  maxLegalBalls = MAX_LEGAL_BALLS
) {
  if (!legalBalls || legalBalls <= 0) {
    return 0;
  }
  return Math.round((totalRuns * maxLegalBalls) / legalBalls);
}

export function calculateStrikeRate(runs, ballsFaced) {
  if (!ballsFaced || ballsFaced <= 0) {
    return 0;
  }
  return (runs * 100) / ballsFaced;
}

export function calculateEconomy(runsConceded, legalBallsBowled) {
  if (!legalBallsBowled || legalBallsBowled <= 0) {
    return 0;
  }
  return (runsConceded * BALLS_PER_OVER) / legalBallsBowled;
}

export function roundTo(value, decimals = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function getTopScorer(battingStats = []) {
  if (!battingStats.length) return null;
  return [...battingStats].sort((a, b) => {
    if (b.runs !== a.runs) return b.runs - a.runs;
    if (a.balls !== b.balls) return a.balls - b.balls;
    return a.battingOrder - b.battingOrder;
  })[0];
}

export function getLeadingWicketTaker(bowlingStats = []) {
  const withActivity = bowlingStats.filter(
    (b) => b.wickets > 0 || b.legalBalls > 0
  );
  if (!withActivity.length) return null;
  return [...withActivity].sort((a, b) => {
    if (b.wickets !== a.wickets) return b.wickets - a.wickets;
    return a.runsConceded - b.runsConceded;
  })[0];
}

/**
 * Computes runs and wickets over the last 5 overs (completed overs + current partial over).
 */
export function calculateLastFiveOvers(overHistory = [], currentOver = null) {
  const combined = [...overHistory];
  if (currentOver && (currentOver.legalBalls > 0 || currentOver.runs > 0)) {
    combined.push({
      runs: currentOver.runs,
      wickets: currentOver.wickets,
      legalBalls: currentOver.legalBalls,
    });
  }
  const windowOvers = combined.slice(-5);
  return windowOvers.reduce(
    (acc, over) => ({
      runs: acc.runs + (over.runs || 0),
      wickets: acc.wickets + (over.wickets || 0),
      oversCount: windowOvers.length,
    }),
    { runs: 0, wickets: 0, oversCount: windowOvers.length }
  );
}
