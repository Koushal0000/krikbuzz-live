import {
  BALLS_PER_OVER,
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
  PLAYER_BY_ID,
  RECENT_DELIVERIES_WINDOW,
  SUPPORTED_WICKET_TYPES,
} from './cricketConstants.js';
import {
  isInningsComplete,
  selectNextBowler,
  startNextMatchCycle,
  startSecondInnings,
} from './matchLifecycle.js';
import { calculateRunRate, roundTo } from './statistics.js';

function cloneState(state) {
  return {
    ...state,
    extras: { ...state.extras },
    partnership: {
      ...state.partnership,
      batterIds: [...state.partnership.batterIds],
    },
    battingStats: state.battingStats.map((b) => ({ ...b })),
    bowlingStats: state.bowlingStats.map((b) => ({ ...b })),
    fallOfWickets: state.fallOfWickets.map((f) => ({ ...f })),
    overHistory: state.overHistory.map((o) => ({ ...o })),
    recentDeliveries: state.recentDeliveries.map((d) => ({ ...d })),
  };
}

function getPlayerName(playerId) {
  return PLAYER_BY_ID[playerId]?.name || playerId;
}

/**
 * Deterministic factual delivery summary derived strictly from committed event data.
 * Never invents shot direction, field placements, emotions, or tactical claims.
 * Never labeled as AI-generated.
 */
export function buildDeterministicCommentary(ballEvent) {
  const striker = getPlayerName(ballEvent.strikerId);

  if (ballEvent.extraType === 'wide') {
    return 'Wide ball. One extra run added.';
  }
  if (ballEvent.extraType === 'no_ball') {
    return 'No ball. One extra run added. Next legal delivery is a free hit.';
  }
  if (ballEvent.wicket) {
    const dismissed = getPlayerName(ballEvent.dismissedPlayerId);
    const how = ballEvent.wicketType || 'out';
    return `${dismissed} is dismissed (${how}).`;
  }
  if (ballEvent.batterRuns === 0) {
    return `${striker} faces a dot ball.`;
  }
  if (ballEvent.batterRuns === 1) {
    return `${striker} scores 1 run.`;
  }
  if (ballEvent.batterRuns === 4) {
    return `${striker} scores four runs.`;
  }
  if (ballEvent.batterRuns === 6) {
    return `${striker} scores six runs.`;
  }
  return `${striker} scores ${ballEvent.batterRuns} runs.`;
}

function getDeliveryBadge(ballEvent) {
  if (ballEvent.extraType === 'wide') return { label: 'Wd', type: 'extra' };
  if (ballEvent.extraType === 'no_ball') return { label: 'Nb', type: 'extra' };
  if (ballEvent.wicket) return { label: 'W', type: 'wicket' };
  if (ballEvent.batterRuns === 0) return { label: '•', type: 'dot' };
  if (ballEvent.batterRuns === 4) return { label: '4', type: 'four' };
  if (ballEvent.batterRuns === 6) return { label: '6', type: 'six' };
  return { label: String(ballEvent.batterRuns), type: 'run' };
}

/**
 * Pure, deterministic cricket scoring transition.
 *
 * Standard cricket balls-faced convention:
 * - Legal delivery: increments `legalBalls`, `bowler.legalBalls`, `striker.balls`, and `partnership.balls`.
 * - No-ball: does NOT increment `legalBalls` or `bowler.legalBalls`, DOES increment `striker.balls`
 *   (MCC Laws / ICC standard: a no-ball counts as a ball faced by the batter).
 * - Wide: does NOT increment `legalBalls`, `bowler.legalBalls`, `striker.balls`, or `partnership.balls`.
 */
export function applyDelivery(rawState, outcome, { timestamp = new Date() } = {}) {
  const state = cloneState(rawState);

  // Backfill newly added per-over breakdown fields safely for restored legacy docs
  state.currentOverBatterRuns = state.currentOverBatterRuns ?? 0;
  state.currentOverExtraRuns = state.currentOverExtraRuns ?? 0;
  state.currentOverWides = state.currentOverWides ?? 0;
  state.currentOverNoBalls = state.currentOverNoBalls ?? 0;

  if (state.legalBalls >= MAX_LEGAL_BALLS) {
    throw new Error('Cannot apply delivery: innings already completed 120 legal balls.');
  }
  if (state.wickets >= MAX_WICKETS) {
    throw new Error('Cannot apply delivery: batting team is already all out.');
  }
  if (state.strikerId === state.nonStrikerId) {
    throw new Error('Invalid state: striker and non-striker cannot be identical.');
  }

  const batterRuns = Number(outcome.batterRuns) || 0;
  const extraRuns = Number(outcome.extraRuns) || 0;
  const extraType = outcome.extraType ?? null;
  const legalBall = Boolean(outcome.legalBall);
  const wicket = Boolean(outcome.wicket);
  const wicketType = wicket ? outcome.wicketType : null;
  const totalRuns = batterRuns + extraRuns;
  const isFreeHitBall = Boolean(state.isFreeHit);

  if (extraType === 'wide' || extraType === 'no_ball') {
    if (legalBall) {
      throw new Error(`${extraType} cannot count as a legal delivery.`);
    }
    if (batterRuns !== 0 || extraRuns !== 1) {
      throw new Error(`${extraType} must use the documented 1-run extra model.`);
    }
    if (wicket) {
      throw new Error(`Ordinary wickets are not permitted on a ${extraType}.`);
    }
  } else if (extraType !== null) {
    throw new Error(`Unsupported extra type: ${extraType}`);
  }

  if (wicket) {
    if (!legalBall) {
      throw new Error('Wicket must occur on a legal delivery in this simulator.');
    }
    if (isFreeHitBall) {
      throw new Error('Ordinary wickets are not permitted on a free-hit delivery.');
    }
    if (!SUPPORTED_WICKET_TYPES.includes(wicketType)) {
      throw new Error(`Unsupported wicket type: ${wicketType}`);
    }
  }

  const seq = state.lastSeq + 1;
  const preOver = Math.floor(state.legalBalls / BALLS_PER_OVER);
  const preBallInOver = (state.legalBalls % BALLS_PER_OVER) + 1;
  const activeCycleId = state.cycleId;
  const activeInnings = state.innings;
  const preStrikerId = state.strikerId;
  const preNonStrikerId = state.nonStrikerId;

  const striker = state.battingStats.find((b) => b.playerId === state.strikerId);
  const bowler = state.bowlingStats.find((b) => b.playerId === state.currentBowlerId);
  if (!striker || !bowler) {
    throw new Error('Active striker or bowler not found in match statistics.');
  }

  // Team score, over counters & extras
  state.lastSeq = seq;
  state.totalRuns += totalRuns;
  state.currentOverRuns += totalRuns;
  state.currentOverBatterRuns += batterRuns;
  state.currentOverExtraRuns += extraRuns;

  if (extraType === 'wide') {
    state.extras.wides += extraRuns;
    state.extras.total += extraRuns;
    state.currentOverWides += extraRuns;
  } else if (extraType === 'no_ball') {
    state.extras.noBalls += extraRuns;
    state.extras.total += extraRuns;
    state.currentOverNoBalls += extraRuns;
    // Standard cricket scoring: a no-ball DOES count as a ball faced by the batter.
    striker.balls += 1;
  }

  // Bowler concedes batter runs + wides + no-balls
  bowler.runsConceded += totalRuns;

  // Free-hit progression
  if (extraType === 'no_ball') {
    state.isFreeHit = true;
  } else if (legalBall) {
    state.isFreeHit = false;
  }

  // Batter & partnership runs
  striker.runs += batterRuns;
  state.partnership.runs += totalRuns;

  if (batterRuns === 4) striker.fours += 1;
  if (batterRuns === 6) striker.sixes += 1;

  let dismissedPlayerId = null;
  let overCompleted = false;
  let completedOver = null;

  if (legalBall) {
    state.legalBalls += 1;
    state.currentOverLegalBalls += 1;
    striker.balls += 1;
    bowler.legalBalls += 1;
    state.partnership.balls += 1;

    if (wicket) {
      dismissedPlayerId = preStrikerId;
      state.wickets += 1;
      state.currentOverWickets += 1;
      bowler.wickets += 1;

      striker.isOut = true;
      striker.dismissalType = wicketType;
      striker.dismissedByBowlerId = bowler.playerId;

      state.fallOfWickets.push({
        wicketNumber: state.wickets,
        playerId: dismissedPlayerId,
        playerName: striker.name,
        score: state.totalRuns,
        legalBalls: state.legalBalls,
        bowlerId: bowler.playerId,
      });

      if (state.wickets < MAX_WICKETS && state.nextBatterIndex < state.battingStats.length) {
        const incoming = state.battingStats[state.nextBatterIndex];
        state.nextBatterIndex += 1;
        state.strikerId = incoming.playerId;
        state.partnership = {
          runs: 0,
          balls: 0,
          batterIds: [state.strikerId, state.nonStrikerId],
        };
      }
    } else if (batterRuns % 2 === 1) {
      const temp = state.strikerId;
      state.strikerId = state.nonStrikerId;
      state.nonStrikerId = temp;
    }

    if (state.currentOverLegalBalls === BALLS_PER_OVER) {
      overCompleted = true;
      if (state.currentOverRuns === 0) {
        bowler.maidens += 1;
      }

      completedOver = {
        cycleId: activeCycleId,
        innings: activeInnings,
        overNumber: preOver + 1,
        overIndex: preOver,
        bowlerId: bowler.playerId,
        runs: state.currentOverRuns,
        batterRuns: state.currentOverBatterRuns,
        extraRuns: state.currentOverExtraRuns,
        wides: state.currentOverWides,
        noBalls: state.currentOverNoBalls,
        wickets: state.currentOverWickets,
        legalBalls: state.currentOverLegalBalls,
      };

      state.overHistory.push(completedOver);
      state.currentOverRuns = 0;
      state.currentOverBatterRuns = 0;
      state.currentOverExtraRuns = 0;
      state.currentOverWides = 0;
      state.currentOverNoBalls = 0;
      state.currentOverLegalBalls = 0;
      state.currentOverWickets = 0;
    }
  }

  // Evaluate lifecycle status before finalizing canonical ball event metadata
  const inningsEnded = isInningsComplete(state);
  const inningsCompleted = inningsEnded;
  const matchCompleted = inningsEnded && activeInnings === 2;

  const ballEvent = {
    matchId: state.matchId,
    cycleId: activeCycleId,
    seq,
    innings: activeInnings,
    over: preOver,
    ballInOver: preBallInOver,
    legalBall,
    battingTeamId: state.battingTeamId,
    bowlingTeamId: state.bowlingTeamId,
    strikerId: preStrikerId,
    nonStrikerId: preNonStrikerId,
    bowlerId: bowler.playerId,
    batterRuns,
    extraRuns,
    extraType,
    totalRuns,
    wicket,
    wicketType,
    dismissedPlayerId,
    isFreeHitBall,
    resultingScore: state.totalRuns,
    resultingWickets: state.wickets,
    resultingLegalBalls: state.legalBalls,
    resultingRunRate: roundTo(calculateRunRate(state.totalRuns, state.legalBalls), 2),
    resultingIsFreeHit: Boolean(state.isFreeHit),
    resultingExtras: {
      wides: state.extras.wides,
      noBalls: state.extras.noBalls,
      total: state.extras.total,
    },
    overCompleted,
    completedOver,
    inningsCompleted,
    matchCompleted,
    timestamp: timestamp instanceof Date ? timestamp : new Date(timestamp),
    commentaryStatus: 'pending',
    commentarySource: 'deterministic',
  };

  ballEvent.commentary = buildDeterministicCommentary(ballEvent);

  const badge = getDeliveryBadge(ballEvent);
  state.recentDeliveries.push({
    seq,
    label: badge.label,
    type: badge.type,
    spoken: ballEvent.commentary,
    over: `${preOver}.${legalBall ? preBallInOver : preBallInOver - 1}`,
    innings: ballEvent.innings,
  });
  if (state.recentDeliveries.length > RECENT_DELIVERIES_WINDOW) {
    state.recentDeliveries = state.recentDeliveries.slice(-RECENT_DELIVERIES_WINDOW);
  }

  let transition = { type: 'none', matchResult: null };

  if (inningsEnded) {
    if (activeInnings === 1) {
      const nextState = startSecondInnings(state);
      transition = { type: 'first_innings_complete', matchResult: null };
      return { nextState, ballEvent, transition };
    }

    const { nextState, result } = startNextMatchCycle(state);
    transition = { type: 'match_complete_next_cycle', matchResult: result };
    return { nextState, ballEvent, transition };
  }

  if (overCompleted) {
    const temp = state.strikerId;
    state.strikerId = state.nonStrikerId;
    state.nonStrikerId = temp;
    state.previousBowlerId = state.currentBowlerId;
    state.currentBowlerId = selectNextBowler(state.bowlingStats, state.previousBowlerId);
  }

  return { nextState: state, ballEvent, transition };
}
