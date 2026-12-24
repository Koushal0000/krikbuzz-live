const MAX_RENDERED_BALLS = 40;
const MAX_RECENT_STRIP = 12;

function getDeliveryBadge(ball) {
  if (ball.extraType === 'wide') return { label: 'Wd', type: 'extra' };
  if (ball.extraType === 'no_ball') return { label: 'Nb', type: 'extra' };
  if (ball.wicket) return { label: 'W', type: 'wicket' };
  if (ball.batterRuns === 0) return { label: '•', type: 'dot' };
  if (ball.batterRuns === 4) return { label: '4', type: 'four' };
  if (ball.batterRuns === 6) return { label: '6', type: 'six' };
  return { label: String(ball.batterRuns), type: 'run' };
}

/**
 * Validates that an incoming WebSocket message is a well-formed canonical ball event.
 */
export function isValidBallEvent(payload) {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.type !== 'ball') return false;
  if (typeof payload.matchId !== 'string' || !payload.matchId) return false;
  if (!Number.isSafeInteger(payload.seq) || payload.seq < 1) return false;
  if (typeof payload.resultingScore !== 'number') return false;
  if (typeof payload.resultingWickets !== 'number') return false;
  if (typeof payload.resultingLegalBalls !== 'number') return false;
  return true;
}

/**
 * Merges ball events in strictly ascending `seq` order, deduplicating by `seq`
 * and bounding rendered feed length.
 */
export function mergeBallsBounded(existing = [], incoming = []) {
  if (!incoming.length) return existing;
  const bySeq = new Map();
  for (const ball of existing) {
    bySeq.set(ball.seq, ball);
  }
  for (const ball of incoming) {
    bySeq.set(ball.seq, ball);
  }
  return Array.from(bySeq.values())
    .sort((a, b) => a.seq - b.seq)
    .slice(-MAX_RENDERED_BALLS);
}

/**
 * Applies a single canonical `ball` event onto the current frontend match state
 * without fetching a new HTTP snapshot.
 *
 * Uses server-authoritative fields for score, wickets, legal balls, overs,
 * run rate, extras, and free-hit state, while keeping player row counters in
 * sync inside the active innings. Returns `{ action: 'apply' | 'duplicate' | 'gap' | 'invalid' }`.
 */
export function applyBallEventToState(currentState, ball) {
  if (!isValidBallEvent(ball)) {
    return { action: 'invalid', state: currentState };
  }

  const { match, balls, lastAppliedSeq } = currentState;

  if (!match) {
    return { action: 'gap', state: currentState };
  }

  if (ball.matchId !== match.matchId) {
    return { action: 'duplicate', state: currentState };
  }

  // Duplicate or already-applied old delivery
  if (ball.seq <= lastAppliedSeq) {
    return { action: 'duplicate', state: currentState };
  }

  // Sequence gap detected — caller must recover via reconnect / replay
  if (ball.seq > lastAppliedSeq + 1) {
    return { action: 'gap', state: currentState };
  }

  const nextBalls = mergeBallsBounded(balls, [ball]);

  // If this ball ended the innings or match cycle, record the ball and advance
  // the cursor while flagging `needsSnapshotRefresh: true` so the context
  // swaps full 11-player rosters / innings summaries cleanly once per innings.
  const isTerminal = Boolean(ball.inningsCompleted || ball.matchCompleted);

  const badge = getDeliveryBadge(ball);
  const nextRecent = [
    ...(match.recentDeliveries || []),
    {
      seq: ball.seq,
      label: badge.label,
      type: badge.type,
      spoken: ball.commentary || '',
      over: ball.oversDisplay,
      innings: ball.innings,
    },
  ].slice(-MAX_RECENT_STRIP);

  // Update active batter & bowler stat rows strictly within the same cycle/innings
  const sameInnings =
    ball.cycleId === match.cycleId && ball.innings === match.innings;

  let nextBattingStats = match.battingStats;
  let nextBowlingStats = match.bowlingStats;
  let nextStriker = match.striker;
  let nextNonStriker = match.nonStriker;
  let nextBowler = match.currentBowler;
  let nextPartnership = match.partnership;
  let nextFallOfWickets = match.fallOfWickets;
  let nextOverHistory = match.overHistory || [];
  let nextCurrentOver = match.currentOver || { runs: 0, wickets: 0, legalBalls: 0 };
  let nextLastFiveOvers = match.lastFiveOvers;

  if (sameInnings) {
    const batterRuns = Number(ball.batterRuns) || 0;
    const totalRuns = Number(ball.totalRuns) || 0;
    const batterFaced = ball.legalBall || ball.extraType === 'no_ball';

    nextBattingStats = (match.battingStats || []).map((batter) => {
      if (batter.playerId !== ball.strikerId) return batter;
      const runs = batter.runs + batterRuns;
      const ballsFaced = batter.balls + (batterFaced ? 1 : 0);
      const fours = batter.fours + (batterRuns === 4 ? 1 : 0);
      const sixes = batter.sixes + (batterRuns === 6 ? 1 : 0);
      const isOut = ball.wicket && ball.dismissedPlayerId === batter.playerId ? true : batter.isOut;
      const dismissalType = isOut ? ball.wicketType || batter.dismissalType : null;
      const dismissedByBowlerId = isOut ? ball.bowlerId : batter.dismissedByBowlerId;
      return {
        ...batter,
        runs,
        balls: ballsFaced,
        fours,
        sixes,
        strikeRate: ballsFaced > 0 ? Math.round((runs * 1000) / ballsFaced) / 10 : 0,
        isOut,
        dismissalType,
        dismissalText: isOut
          ? `${dismissalType || 'out'} b ${ball.bowlerName || 'bowler'}`
          : 'not out',
        dismissedByBowlerId,
      };
    });

    nextBowlingStats = (match.bowlingStats || []).map((bowler) => {
      if (bowler.playerId !== ball.bowlerId) return bowler;
      const legalBalls = bowler.legalBalls + (ball.legalBall ? 1 : 0);
      const runsConceded = bowler.runsConceded + totalRuns;
      const wickets = bowler.wickets + (ball.wicket ? 1 : 0);
      const maidens =
        bowler.maidens +
        (ball.overCompleted && ball.completedOver?.runs === 0 ? 1 : 0);
      const completed = Math.floor(legalBalls / 6);
      const rem = legalBalls % 6;
      return {
        ...bowler,
        legalBalls,
        overs: `${completed}.${rem}`,
        runsConceded,
        wickets,
        maidens,
        economy:
          legalBalls > 0 ? Math.round(((runsConceded * 6) / legalBalls) * 100) / 100 : 0,
      };
    });

    // Keep overHistory, currentOver, and lastFiveOvers synchronized across all 20 overs
    if (ball.overCompleted) {
      const finishedOver = {
        overNumber: ball.completedOver?.overNumber ?? ball.over + 1,
        runs: ball.completedOver?.runs ?? (nextCurrentOver.runs + totalRuns),
        wickets: ball.completedOver?.wickets ?? (nextCurrentOver.wickets + (ball.wicket ? 1 : 0)),
        legalBalls: 6,
      };
      nextOverHistory = [...nextOverHistory, finishedOver].slice(-5);
      nextCurrentOver = { runs: 0, wickets: 0, legalBalls: 0 };
    } else {
      nextCurrentOver = {
        runs: (nextCurrentOver.runs || 0) + totalRuns,
        wickets: (nextCurrentOver.wickets || 0) + (ball.wicket ? 1 : 0),
        legalBalls: (nextCurrentOver.legalBalls || 0) + (ball.legalBall ? 1 : 0),
      };
    }

    if (match.overHistory || match.currentOver) {
      const combined = [...nextOverHistory];
      if (nextCurrentOver.legalBalls > 0 || nextCurrentOver.runs > 0 || nextCurrentOver.wickets > 0) {
        combined.push(nextCurrentOver);
      }
      const windowOvers = combined.slice(-5);
      nextLastFiveOvers = windowOvers.reduce(
        (acc, o) => ({
          runs: acc.runs + (o.runs || 0),
          wickets: acc.wickets + (o.wickets || 0),
          oversCount: windowOvers.length,
        }),
        { runs: 0, wickets: 0, oversCount: windowOvers.length }
      );
    } else if (ball.resultingLegalBalls <= 30) {
      nextLastFiveOvers = {
        runs: ball.resultingScore,
        wickets: ball.resultingWickets,
        oversCount: Math.max(1, Math.ceil(ball.resultingLegalBalls / 6)),
      };
    }

    if (ball.wicket && ball.dismissedPlayerId) {
      nextFallOfWickets = [
        ...(match.fallOfWickets || []),
        {
          wicketNumber: ball.resultingWickets,
          playerId: ball.dismissedPlayerId,
          playerName: ball.dismissedPlayerName || ball.dismissedPlayerId,
          score: ball.resultingScore,
          legalBalls: ball.resultingLegalBalls,
          overs: ball.oversDisplay,
          bowlerId: ball.bowlerId,
        },
      ];
      nextPartnership = { runs: 0, balls: 0, batterIds: [] };
    } else if (match.partnership) {
      nextPartnership = {
        ...match.partnership,
        runs: (match.partnership.runs || 0) + totalRuns,
        balls: (match.partnership.balls || 0) + (ball.legalBall ? 1 : 0),
      };
    }

    // Derive post-delivery striker/non-striker so dismissed batters never remain active
    let activeStrikerId = ball.strikerId;
    let activeNonStrikerId = ball.nonStrikerId;

    if (ball.wicket && ball.dismissedPlayerId === ball.strikerId) {
      const incoming = nextBattingStats
        .slice()
        .sort((a, b) => (a.battingOrder || 0) - (b.battingOrder || 0))
        .find(
          (b) =>
            !b.isOut &&
            b.playerId !== ball.nonStrikerId &&
            b.playerId !== ball.dismissedPlayerId
        );
      activeStrikerId = incoming ? incoming.playerId : null;
    } else if (batterRuns % 2 === 1) {
      const prev = activeStrikerId;
      activeStrikerId = activeNonStrikerId;
      activeNonStrikerId = prev;
    }

    if (ball.overCompleted) {
      const prev = activeStrikerId;
      activeStrikerId = activeNonStrikerId;
      activeNonStrikerId = prev;
    }

    nextStriker = nextBattingStats.find((b) => b.playerId === activeStrikerId) || null;
    nextNonStriker = nextBattingStats.find((b) => b.playerId === activeNonStrikerId) || null;
    nextBowler = nextBowlingStats.find((b) => b.playerId === ball.bowlerId) || nextBowler;
  }

  const maxLegalBalls = (match.oversLimit || 20) * 6;
  const isChase = match.innings === 2 && match.target !== null;
  const runsNeeded = isChase ? Math.max(0, match.target - ball.resultingScore) : null;
  const ballsRemaining = isChase ? Math.max(0, maxLegalBalls - ball.resultingLegalBalls) : null;

  const nextMatch = {
    ...match,
    lastSeq: ball.seq,
    totalRuns: ball.resultingScore,
    wickets: ball.resultingWickets,
    legalBalls: ball.resultingLegalBalls,
    overs: ball.oversDisplay,
    runRate: ball.resultingRunRate ?? match.runRate,
    projectedTotal:
      !isChase && ball.resultingLegalBalls > 0
        ? Math.round((ball.resultingScore * maxLegalBalls) / ball.resultingLegalBalls)
        : match.projectedTotal,
    runsNeeded,
    ballsRemaining,
    requiredRunRate:
      isChase && ballsRemaining > 0
        ? Math.round(((runsNeeded * 6) / ballsRemaining) * 100) / 100
        : isChase
        ? 0
        : null,
    isFreeHit: Boolean(ball.resultingIsFreeHit),
    extras: ball.resultingExtras || match.extras,
    recentDeliveries: nextRecent,
    battingStats: nextBattingStats,
    bowlingStats: nextBowlingStats,
    striker: nextStriker,
    nonStriker: nextNonStriker,
    currentBowler: nextBowler,
    partnership: nextPartnership,
    lastFiveOvers: nextLastFiveOvers,
    overHistory: nextOverHistory,
    currentOver: nextCurrentOver,
    fallOfWickets: nextFallOfWickets,
    updatedAt: ball.timestamp || match.updatedAt,
  };

  return {
    action: 'apply',
    needsSnapshotRefresh: isTerminal,
    state: {
      match: nextMatch,
      balls: nextBalls,
      lastAppliedSeq: ball.seq,
    },
  };
}
