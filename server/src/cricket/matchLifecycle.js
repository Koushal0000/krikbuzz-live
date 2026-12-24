import {
  DEMO_MATCH_ID,
  getBowlingOrder,
  getOpposingTeamId,
  getTeamConfig,
  MATCH_LABEL,
  MAX_LEGAL_BALLS,
  MAX_LEGAL_BALLS_PER_BOWLER,
  MAX_WICKETS,
  TOURNAMENT_NAME,
  VENUE_NAME,
} from './cricketConstants.js';

export function createBattingStats(teamId) {
  const team = getTeamConfig(teamId);
  return team.players.map((player, index) => ({
    playerId: player.playerId,
    name: player.name,
    role: player.role,
    battingOrder: index + 1,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    isOut: false,
    dismissalType: null,
    dismissedByBowlerId: null,
  }));
}

export function createBowlingStats(teamId) {
  const bowlingOrder = getBowlingOrder(teamId);
  const team = getTeamConfig(teamId);
  const byId = new Map(team.players.map((p) => [p.playerId, p]));

  return bowlingOrder.map((playerId) => {
    const player = byId.get(playerId);
    return {
      playerId,
      name: player.name,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      maidens: 0,
    };
  });
}

/**
 * Selects the next eligible bowler ensuring:
 * - No consecutive overs by the same bowler
 * - Maximum 4 overs (24 legal balls) per bowler in a T20 innings
 * - Balanced, predictable round-robin rotation
 */
export function selectNextBowler(bowlingStats, previousBowlerId) {
  const eligible = bowlingStats.filter(
    (b) => b.playerId !== previousBowlerId && b.legalBalls < MAX_LEGAL_BALLS_PER_BOWLER
  );

  if (eligible.length > 0) {
    // Choose the eligible bowler with the fewest balls bowled so far,
    // preserving squad order as the deterministic tie-breaker.
    return eligible.reduce((best, candidate) =>
      candidate.legalBalls < best.legalBalls ? candidate : best
    ).playerId;
  }

  // Fallback only if squad configuration violated T20 capacity
  const remaining = bowlingStats.find((b) => b.legalBalls < MAX_LEGAL_BALLS_PER_BOWLER);
  if (remaining) return remaining.playerId;
  throw new Error('No eligible bowlers remain with overs available.');
}

function createInningsFields(battingTeamId, bowlingTeamId, inningsNumber, target = null) {
  const battingStats = createBattingStats(battingTeamId);
  const bowlingStats = createBowlingStats(bowlingTeamId);

  return {
    innings: inningsNumber,
    battingTeamId,
    bowlingTeamId,
    strikerId: battingStats[0].playerId,
    nonStrikerId: battingStats[1].playerId,
    nextBatterIndex: 2,
    currentBowlerId: bowlingStats[0].playerId,
    previousBowlerId: null,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    currentOverRuns: 0,
    currentOverBatterRuns: 0,
    currentOverExtraRuns: 0,
    currentOverWides: 0,
    currentOverNoBalls: 0,
    currentOverLegalBalls: 0,
    currentOverWickets: 0,
    isFreeHit: false,
    extras: {
      wides: 0,
      noBalls: 0,
      total: 0,
    },
    partnership: {
      runs: 0,
      balls: 0,
      batterIds: [battingStats[0].playerId, battingStats[1].playerId],
    },
    battingStats,
    bowlingStats,
    fallOfWickets: [],
    overHistory: [],
    recentDeliveries: [],
    target,
  };
}

/**
 * Builds a brand-new persistent match document state for cycle `cycleNumber`.
 */
export function createInitialMatchState({
  matchId = DEMO_MATCH_ID,
  cycleNumber = 1,
  cycleId = `${matchId}-c${cycleNumber}`,
  lastSeq = 0,
  startingBattingTeamId = 'MUM',
  lastMatchResult = null,
} = {}) {
  const bowlingTeamId = getOpposingTeamId(startingBattingTeamId);
  const inningsFields = createInningsFields(startingBattingTeamId, bowlingTeamId, 1, null);

  return {
    matchId,
    tournament: TOURNAMENT_NAME,
    matchLabel: MATCH_LABEL,
    venue: VENUE_NAME,
    status: 'live_simulation',
    cycleNumber,
    cycleId,
    startingBattingTeamId,
    lastSeq,
    firstInningsSummary: null,
    lastMatchResult,
    ...inningsFields,
  };
}

export function isInningsComplete(state) {
  if (state.legalBalls >= MAX_LEGAL_BALLS) return true;
  if (state.wickets >= MAX_WICKETS) return true;
  if (state.innings === 2 && state.target !== null && state.totalRuns >= state.target) {
    return true;
  }
  return false;
}

export function summarizeCurrentInnings(state) {
  return {
    innings: state.innings,
    teamId: state.battingTeamId,
    bowlingTeamId: state.bowlingTeamId,
    totalRuns: state.totalRuns,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    extras: { ...state.extras },
    battingStats: state.battingStats.map((b) => ({ ...b })),
    bowlingStats: state.bowlingStats.map((b) => ({ ...b })),
    fallOfWickets: state.fallOfWickets.map((f) => ({ ...f })),
    overHistory: state.overHistory.map((o) => ({ ...o })),
  };
}

/**
 * Transitions cleanly from completed 1st innings to 2nd innings chase.
 * Preserves global `lastSeq` and archived 1st innings statistics.
 */
export function startSecondInnings(completedFirstInningsState) {
  const firstInningsSummary = summarizeCurrentInnings(completedFirstInningsState);
  const nextBattingTeamId = completedFirstInningsState.bowlingTeamId;
  const nextBowlingTeamId = completedFirstInningsState.battingTeamId;
  const target = completedFirstInningsState.totalRuns + 1;

  return {
    ...completedFirstInningsState,
    firstInningsSummary,
    ...createInningsFields(nextBattingTeamId, nextBowlingTeamId, 2, target),
  };
}

/**
 * Determines final T20 match outcome supporting win by runs, win by wickets, or tie.
 */
export function buildMatchResult(completedSecondInningsState) {
  const firstTotal = completedSecondInningsState.firstInningsSummary?.totalRuns ?? 0;
  const secondTotal = completedSecondInningsState.totalRuns;
  const firstTeamId = completedSecondInningsState.firstInningsSummary?.teamId;
  const secondTeamId = completedSecondInningsState.battingTeamId;
  const firstTeam = getTeamConfig(firstTeamId);
  const secondTeam = getTeamConfig(secondTeamId);

  if (secondTotal > firstTotal) {
    const wicketsRemaining = MAX_WICKETS - completedSecondInningsState.wickets;
    return {
      cycleId: completedSecondInningsState.cycleId,
      outcome: 'wickets',
      winnerTeamId: secondTeamId,
      margin: wicketsRemaining,
      summary: `${secondTeam.name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
      firstInningsScore: `${firstTotal}/${completedSecondInningsState.firstInningsSummary.wickets}`,
      secondInningsScore: `${secondTotal}/${completedSecondInningsState.wickets}`,
      completedAt: new Date().toISOString(),
    };
  }

  if (firstTotal > secondTotal) {
    const runsMargin = firstTotal - secondTotal;
    return {
      cycleId: completedSecondInningsState.cycleId,
      outcome: 'runs',
      winnerTeamId: firstTeamId,
      margin: runsMargin,
      summary: `${firstTeam.name} won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`,
      firstInningsScore: `${firstTotal}/${completedSecondInningsState.firstInningsSummary.wickets}`,
      secondInningsScore: `${secondTotal}/${completedSecondInningsState.wickets}`,
      completedAt: new Date().toISOString(),
    };
  }

  return {
    cycleId: completedSecondInningsState.cycleId,
    outcome: 'tie',
    winnerTeamId: null,
    margin: 0,
    summary: 'Match tied',
    firstInningsScore: `${firstTotal}/${completedSecondInningsState.firstInningsSummary.wickets}`,
    secondInningsScore: `${secondTotal}/${completedSecondInningsState.wickets}`,
    completedAt: new Date().toISOString(),
  };
}

/**
 * Loops immediately into the next match cycle after completion while strictly
 * preserving the public `matchId` (`demo`) and monotonic global `lastSeq`.
 */
export function startNextMatchCycle(completedState) {
  const matchResult = buildMatchResult(completedState);
  const nextCycleNumber = completedState.cycleNumber + 1;
  const nextStartingBattingTeamId = getOpposingTeamId(
    completedState.startingBattingTeamId || 'MUM'
  );

  return {
    result: matchResult,
    nextState: createInitialMatchState({
      matchId: completedState.matchId,
      cycleNumber: nextCycleNumber,
      cycleId: `${completedState.matchId}-c${nextCycleNumber}`,
      lastSeq: completedState.lastSeq,
      startingBattingTeamId: nextStartingBattingTeamId,
      lastMatchResult: matchResult,
    }),
  };
}
