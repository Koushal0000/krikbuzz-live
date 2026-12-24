import {
  DEMO_MATCH_ID,
  getTeamConfig,
  MAX_LEGAL_BALLS,
  PLAYER_BY_ID,
} from '../cricket/cricketConstants.js';
import { createInitialMatchState } from '../cricket/matchLifecycle.js';
import {
  calculateEconomy,
  calculateLastFiveOvers,
  calculateProjectedTotal,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
  getLeadingWicketTaker,
  getTopScorer,
  roundTo,
} from '../cricket/statistics.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { AppError } from '../utils/errors.js';

/**
 * Canonical ball event serialization shared between REST replay and future
 * Milestone 3 WebSocket broadcasting.
 * Always contains `type: "ball"` and strictly increasing integer `seq`.
 */
export function serializeBallEvent(ball) {
  const strikerName = PLAYER_BY_ID[ball.strikerId]?.name || ball.strikerId;
  const nonStrikerName = PLAYER_BY_ID[ball.nonStrikerId]?.name || ball.nonStrikerId;
  const bowlerName = PLAYER_BY_ID[ball.bowlerId]?.name || ball.bowlerId;
  const dismissedPlayerName = ball.dismissedPlayerId
    ? PLAYER_BY_ID[ball.dismissedPlayerId]?.name || ball.dismissedPlayerId
    : null;

  return {
    type: 'ball',
    matchId: ball.matchId,
    cycleId: ball.cycleId,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    oversDisplay: formatOvers(ball.resultingLegalBalls),
    legalBall: ball.legalBall,
    battingTeamId: ball.battingTeamId,
    bowlingTeamId: ball.bowlingTeamId,
    strikerId: ball.strikerId,
    strikerName,
    nonStrikerId: ball.nonStrikerId,
    nonStrikerName,
    bowlerId: ball.bowlerId,
    bowlerName,
    batterRuns: ball.batterRuns,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType ?? null,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    wicketType: ball.wicketType ?? null,
    dismissedPlayerId: ball.dismissedPlayerId ?? null,
    dismissedPlayerName,
    isFreeHitBall: Boolean(ball.isFreeHitBall),
    resultingScore: ball.resultingScore,
    resultingWickets: ball.resultingWickets,
    resultingLegalBalls: ball.resultingLegalBalls,
    resultingRunRate:
      ball.resultingRunRate ??
      roundTo(calculateRunRate(ball.resultingScore, ball.resultingLegalBalls), 2),
    resultingIsFreeHit: Boolean(ball.resultingIsFreeHit),
    resultingExtras: ball.resultingExtras || { wides: 0, noBalls: 0, total: 0 },
    overCompleted: Boolean(ball.overCompleted),
    completedOver: ball.completedOver || null,
    inningsCompleted: Boolean(ball.inningsCompleted),
    matchCompleted: Boolean(ball.matchCompleted),
    timestamp:
      ball.timestamp instanceof Date
        ? ball.timestamp.toISOString()
        : new Date(ball.timestamp).toISOString(),
    commentary: ball.aiCommentary || ball.factualCommentary || ball.commentary || null,
    factualCommentary: ball.factualCommentary || ball.commentary || null,
    aiCommentary: ball.aiCommentary || null,
    commentaryStatus: ball.commentaryStatus ?? 'pending',
    commentarySource: ball.aiCommentary ? 'ai' : ball.commentarySource ?? 'deterministic',
    commentaryGeneratedAt: ball.commentaryGeneratedAt
      ? new Date(ball.commentaryGeneratedAt).toISOString()
      : null,
  };
}

function enrichBattingStats(battingStats = []) {
  return battingStats.map((batter) => ({
    ...batter,
    strikeRate: roundTo(calculateStrikeRate(batter.runs, batter.balls), 1),
    dismissalText: batter.isOut
      ? `${batter.dismissalType || 'out'} b ${
          PLAYER_BY_ID[batter.dismissedByBowlerId]?.name || 'bowler'
        }`
      : 'not out',
  }));
}

function enrichBowlingStats(bowlingStats = []) {
  return bowlingStats.map((bowler) => ({
    ...bowler,
    overs: formatOvers(bowler.legalBalls),
    economy: roundTo(calculateEconomy(bowler.runsConceded, bowler.legalBalls), 2),
  }));
}

function enrichInningsSummary(summary) {
  if (!summary) return null;
  const team = getTeamConfig(summary.teamId);
  return {
    innings: summary.innings,
    teamId: summary.teamId,
    teamName: team.name,
    teamCode: team.code,
    totalRuns: summary.totalRuns,
    wickets: summary.wickets,
    legalBalls: summary.legalBalls,
    overs: formatOvers(summary.legalBalls),
    runRate: roundTo(calculateRunRate(summary.totalRuns, summary.legalBalls), 2),
    extras: summary.extras,
    battingStats: enrichBattingStats(summary.battingStats),
    bowlingStats: enrichBowlingStats(summary.bowlingStats),
    fallOfWickets: (summary.fallOfWickets || []).map((fow) => ({
      ...fow,
      overs: formatOvers(fow.legalBalls),
    })),
  };
}

/**
 * Formats an authoritative Match document with computed display statistics.
 */
export function serializeMatchSnapshot(matchDoc) {
  const m = typeof matchDoc.toObject === 'function' ? matchDoc.toObject() : matchDoc;
  const battingTeam = getTeamConfig(m.battingTeamId);
  const bowlingTeam = getTeamConfig(m.bowlingTeamId);

  const enrichedBatting = enrichBattingStats(m.battingStats);
  const enrichedBowling = enrichBowlingStats(m.bowlingStats);

  const striker = enrichedBatting.find((b) => b.playerId === m.strikerId) || null;
  const nonStriker = enrichedBatting.find((b) => b.playerId === m.nonStrikerId) || null;
  const currentBowler =
    enrichedBowling.find((b) => b.playerId === m.currentBowlerId) || null;

  const runRateRaw = calculateRunRate(m.totalRuns, m.legalBalls);
  const requiredRunRateRaw =
    m.innings === 2
      ? calculateRequiredRunRate(m.target, m.totalRuns, m.legalBalls, MAX_LEGAL_BALLS)
      : null;

  const lastFive = calculateLastFiveOvers(m.overHistory, {
    runs: m.currentOverRuns,
    wickets: m.currentOverWickets,
    legalBalls: m.currentOverLegalBalls,
  });

  const topScorer = getTopScorer(enrichedBatting);
  const leadingWicketTaker = getLeadingWicketTaker(enrichedBowling);

  return {
    id: m.matchId,
    matchId: m.matchId,
    tournament: m.tournament,
    matchLabel: m.matchLabel,
    venue: m.venue,
    status: m.status,
    cycleNumber: m.cycleNumber,
    cycleId: m.cycleId,
    lastSeq: m.lastSeq,
    innings: m.innings,
    oversLimit: MAX_LEGAL_BALLS / 6,
    totalRuns: m.totalRuns,
    wickets: m.wickets,
    legalBalls: m.legalBalls,
    overs: formatOvers(m.legalBalls),
    runRate: roundTo(runRateRaw, 2),
    projectedTotal:
      m.innings === 1 ? calculateProjectedTotal(m.totalRuns, m.legalBalls) : null,
    target: m.target,
    runsNeeded:
      m.innings === 2 && m.target !== null
        ? Math.max(0, m.target - m.totalRuns)
        : null,
    ballsRemaining:
      m.innings === 2 ? Math.max(0, MAX_LEGAL_BALLS - m.legalBalls) : null,
    requiredRunRate: roundTo(requiredRunRateRaw, 2),
    isFreeHit: Boolean(m.isFreeHit),
    battingTeam: {
      teamId: battingTeam.teamId,
      code: battingTeam.code,
      name: battingTeam.name,
      shortName: battingTeam.shortName,
      accent: battingTeam.accent,
      crestStyle: battingTeam.crestStyle,
    },
    bowlingTeam: {
      teamId: bowlingTeam.teamId,
      code: bowlingTeam.code,
      name: bowlingTeam.name,
      shortName: bowlingTeam.shortName,
      accent: bowlingTeam.accent,
      crestStyle: bowlingTeam.crestStyle,
    },
    striker,
    nonStriker,
    currentBowler,
    extras: m.extras,
    partnership: m.partnership,
    lastFiveOvers: lastFive,
    overHistory: (m.overHistory || []).slice(-5).map((o) => ({
      overNumber: o.overNumber,
      runs: o.runs,
      wickets: o.wickets,
      legalBalls: o.legalBalls,
    })),
    currentOver: {
      runs: m.currentOverRuns || 0,
      wickets: m.currentOverWickets || 0,
      legalBalls: m.currentOverLegalBalls || 0,
    },
    recentDeliveries: m.recentDeliveries || [],
    battingStats: enrichedBatting,
    bowlingStats: enrichedBowling,
    fallOfWickets: (m.fallOfWickets || []).map((fow) => ({
      ...fow,
      overs: formatOvers(fow.legalBalls),
    })),
    firstInningsSummary: enrichInningsSummary(m.firstInningsSummary),
    lastMatchResult: m.lastMatchResult || null,
    topScorer,
    leadingWicketTaker,
    updatedAt: m.updatedAt ? new Date(m.updatedAt).toISOString() : null,
  };
}

/**
 * Ensures the persistent `demo` match exists in MongoDB.
 * Safe against concurrent startup races via unique index on `matchId`.
 */
export async function ensureDemoMatch(matchId = DEMO_MATCH_ID) {
  const existing = await Match.findOne({ matchId });
  if (existing) {
    return existing;
  }

  const initialState = createInitialMatchState({ matchId });
  try {
    return await Match.create(initialState);
  } catch (err) {
    if (err?.code === 11000) {
      return Match.findOne({ matchId });
    }
    throw err;
  }
}

export async function listMatches() {
  await ensureDemoMatch(DEMO_MATCH_ID);
  const docs = await Match.find({}).sort({ matchId: 1 });
  return docs.map(serializeMatchSnapshot);
}

export async function getMatchById(matchId) {
  const doc = await Match.findOne({ matchId });
  if (!doc) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }
  return serializeMatchSnapshot(doc);
}

/**
 * Mandatory replay query: returns EVERY persisted delivery with `seq > since`
 * sorted strictly ascending, with no duplicates and no silent truncation.
 */
export async function getBallsSince(matchId, since = 0) {
  const exists = await Match.exists({ matchId });
  if (!exists) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const balls = await Ball.find({
    matchId,
    seq: { $gt: since },
  })
    .sort({ seq: 1 })
    .lean();

  return balls.map(serializeBallEvent);
}

/**
 * Bounded recent deliveries endpoint for initial UI hydration without loading
 * the entire multi-month delivery history.
 */
export async function getRecentBalls(matchId, limit = 30) {
  const match = await Match.findOne({ matchId }).select('lastSeq').lean();
  if (!match) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const balls = await Ball.find({ matchId })
    .sort({ seq: -1 })
    .limit(limit)
    .lean();

  balls.reverse();

  return {
    balls: balls.map(serializeBallEvent),
    latestSeq: match.lastSeq,
  };
}
