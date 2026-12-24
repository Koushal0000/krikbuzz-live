import { describe, expect, it } from 'vitest';
import {
  MAX_LEGAL_BALLS,
  MAX_LEGAL_BALLS_PER_BOWLER,
  MAX_WICKETS,
} from '../src/cricket/cricketConstants.js';
import { buildOutcome, generateDeliveryOutcome } from '../src/cricket/deliveryGenerator.js';
import { createInitialMatchState } from '../src/cricket/matchLifecycle.js';
import { applyDelivery } from '../src/cricket/scoringEngine.js';
import {
  calculateEconomy,
  calculateLastFiveOvers,
  calculateProjectedTotal,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
} from '../src/cricket/statistics.js';

function createSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function playBalls(state, outcomes) {
  let current = state;
  const events = [];
  const transitions = [];
  for (const outcome of outcomes) {
    const res = applyDelivery(current, outcome, { timestamp: new Date('2026-12-22T00:00:00Z') });
    current = res.nextState;
    events.push(res.ballEvent);
    transitions.push(res.transition);
  }
  return { state: current, events, transitions };
}

describe('Cricket statistics helpers', () => {
  it('formats legal deliveries into overs strings accurately (never floats)', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(22)).toBe('3.4');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('calculates run rate, required run rate, projected total, strike rate & economy', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(36, 24)).toBeCloseTo(9.0, 5);
    expect(calculateRequiredRunRate(181, 151, 90, 120)).toBeCloseTo(6.0, 5);
    expect(calculateProjectedTotal(50, 30, 120)).toBe(200);
    expect(calculateStrikeRate(45, 30)).toBeCloseTo(150, 5);
    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateEconomy(24, 18)).toBeCloseTo(8.0, 5);
    expect(calculateEconomy(0, 0)).toBe(0);
  });

  it('summarizes last five overs including current partial over', () => {
    const history = [
      { runs: 4, wickets: 0, legalBalls: 6 },
      { runs: 6, wickets: 0, legalBalls: 6 },
      { runs: 8, wickets: 1, legalBalls: 6 },
      { runs: 10, wickets: 0, legalBalls: 6 },
      { runs: 12, wickets: 1, legalBalls: 6 },
    ];
    const summary = calculateLastFiveOvers(history, { runs: 7, wickets: 0, legalBalls: 3 });
    expect(summary).toEqual({ runs: 43, wickets: 2, oversCount: 5 });
  });
});

describe('Deterministic delivery scoring rules', () => {
  it('handles dot, single (strike rotation), double, triple, four, six', () => {
    const start = createInitialMatchState();
    const openingA = start.strikerId;
    const openingB = start.nonStrikerId;

    const r1 = applyDelivery(start, buildOutcome('dot'));
    expect(r1.nextState.totalRuns).toBe(0);
    expect(r1.nextState.legalBalls).toBe(1);
    expect(r1.nextState.strikerId).toBe(openingA);

    const r2 = applyDelivery(r1.nextState, buildOutcome('single'));
    expect(r2.nextState.totalRuns).toBe(1);
    expect(r2.nextState.strikerId).toBe(openingB);

    const r3 = applyDelivery(r2.nextState, buildOutcome('double'));
    expect(r3.nextState.totalRuns).toBe(3);
    expect(r3.nextState.strikerId).toBe(openingB);

    const r4 = applyDelivery(r3.nextState, buildOutcome('triple'));
    expect(r4.nextState.totalRuns).toBe(6);
    expect(r4.nextState.strikerId).toBe(openingA);

    const r5 = applyDelivery(r4.nextState, buildOutcome('four'));
    expect(r5.nextState.totalRuns).toBe(10);
    expect(r5.nextState.battingStats[0].fours).toBe(1);

    const r6 = applyDelivery(r5.nextState, buildOutcome('six'));
    expect(r6.nextState.totalRuns).toBe(16);
    expect(r6.nextState.legalBalls).toBe(6);
    expect(r6.nextState.battingStats[0].sixes).toBe(1);
    // Over completed -> strike swaps & bowler rotates
    expect(r6.nextState.strikerId).toBe(openingB);
    expect(r6.nextState.currentBowlerId).not.toBe(start.currentBowlerId);
    expect(r6.nextState.overHistory).toHaveLength(1);
  });

  it('counts no-ball as ball faced by batter while wide does not (standard cricket rule)', () => {
    const start = createInitialMatchState();
    const res = playBalls(start, [
      buildOutcome('wide'),
      buildOutcome('wide'),
      buildOutcome('no_ball'),
      buildOutcome('wide'),
    ]);

    expect(res.state.totalRuns).toBe(4);
    expect(res.state.extras).toEqual({ wides: 3, noBalls: 1, total: 4 });
    expect(res.state.legalBalls).toBe(0);
    // Standard cricket convention: no-ball counts in batter balls faced, wide does not.
    expect(res.state.battingStats[0].balls).toBe(1);
    expect(res.state.bowlingStats[0].legalBalls).toBe(0);
    expect(res.state.partnership.balls).toBe(0);
    expect(res.state.bowlingStats[0].runsConceded).toBe(4);
    expect(res.state.isFreeHit).toBe(true); // wide preserved free hit!
    expect(res.events[2].resultingIsFreeHit).toBe(true);
    expect(res.events[3].resultingIsFreeHit).toBe(true);
    expect(res.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('populates completedOver breakdown (including extras) and canonical scoreboard state', () => {
    const start = createInitialMatchState();
    const res = playBalls(start, [
      buildOutcome('wide'),
      buildOutcome('no_ball'),
      buildOutcome('four'),
      buildOutcome('dot'),
      buildOutcome('dot'),
      buildOutcome('six'),
      buildOutcome('dot'),
      buildOutcome('single'),
    ]);

    // First 7 events do not finish the over
    for (let i = 0; i < 7; i++) {
      expect(res.events[i].overCompleted).toBe(false);
      expect(res.events[i].completedOver).toBeNull();
    }

    // 8th event (6th legal ball) completes over 1 with exact extras breakdown
    const endOverBall = res.events[7];
    expect(endOverBall.overCompleted).toBe(true);
    expect(endOverBall.completedOver).toEqual({
      cycleId: 'demo-c1',
      innings: 1,
      overNumber: 1,
      overIndex: 0,
      bowlerId: start.currentBowlerId,
      runs: 13,
      batterRuns: 11,
      extraRuns: 2,
      wides: 1,
      noBalls: 1,
      wickets: 0,
      legalBalls: 6,
    });
    expect(endOverBall.resultingScore).toBe(13);
    expect(endOverBall.resultingLegalBalls).toBe(6);
    expect(endOverBall.resultingRunRate).toBe(13);
    expect(endOverBall.resultingExtras).toEqual({ wides: 1, noBalls: 1, total: 2 });
    expect(endOverBall.resultingIsFreeHit).toBe(false);
  });

  it('enforces free-hit restriction and rejects invalid wickets on extras/free hits', () => {
    const start = createInitialMatchState();
    const afterNb = applyDelivery(start, buildOutcome('no_ball')).nextState;
    expect(afterNb.isFreeHit).toBe(true);

    expect(() => applyDelivery(afterNb, buildOutcome('wicket', 'bowled'))).toThrow(/free-hit/i);
    expect(() =>
      applyDelivery(start, {
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'wide',
        legalBall: false,
        wicket: true,
        wicketType: 'caught',
      })
    ).toThrow(/not permitted on a wide/i);

    // Generator never emits ordinary wickets on free hits
    const rng = createSeededRng(7);
    for (let i = 0; i < 200; i++) {
      const generated = generateDeliveryOutcome(afterNb, rng);
      expect(generated.wicket).toBe(false);
    }

    // Legal dot clears free hit
    const afterLegal = applyDelivery(afterNb, buildOutcome('dot')).nextState;
    expect(afterLegal.isFreeHit).toBe(false);
  });

  it('handles legal wicket, resets partnership, and handles wicket on final ball of over', () => {
    const start = createInitialMatchState();
    const openingB = start.nonStrikerId;

    const { state } = playBalls(start, [
      buildOutcome('four'),
      buildOutcome('dot'),
      buildOutcome('dot'),
      buildOutcome('dot'),
      buildOutcome('dot'),
      buildOutcome('wicket', 'caught'), // 6th legal ball!
    ]);

    expect(state.wickets).toBe(1);
    expect(state.legalBalls).toBe(6);
    expect(state.partnership.runs).toBe(0);
    expect(state.partnership.balls).toBe(0);
    expect(state.battingStats[0].isOut).toBe(true);
    expect(state.fallOfWickets).toHaveLength(1);
    // New batter enters striker spot, then end-of-over swap puts openingB on strike
    expect(state.strikerId).toBe(openingB);
    expect(state.nonStrikerId).toBe(state.battingStats[2].playerId);
  });

  it('enforces bowler rotation (no consecutive overs, max 4 overs per bowler)', () => {
    let state = createInitialMatchState();
    const overBowlers = [];

    for (let over = 0; over < 20; over++) {
      overBowlers.push(state.currentBowlerId);
      for (let b = 0; b < 6; b++) {
        state = applyDelivery(state, buildOutcome('dot')).nextState;
      }
    }

    // First innings completed -> moved to 2nd innings with target 1
    expect(state.innings).toBe(2);
    expect(state.target).toBe(1);
    expect(state.firstInningsSummary.legalBalls).toBe(120);

    for (let i = 1; i < overBowlers.length; i++) {
      expect(overBowlers[i]).not.toBe(overBowlers[i - 1]);
    }
    for (const bowler of state.firstInningsSummary.bowlingStats) {
      expect(bowler.legalBalls).toBeLessThanOrEqual(MAX_LEGAL_BALLS_PER_BOWLER);
    }
  });
});

describe('Innings lifecycle & match outcomes', () => {
  it('ends first innings on all-out (10 wickets) and starts second innings chase', () => {
    const start = createInitialMatchState();
    const { state, transitions } = playBalls(
      start,
      Array.from({ length: 10 }, () => buildOutcome('wicket', 'bowled'))
    );

    expect(transitions[9].type).toBe('first_innings_complete');
    expect(state.innings).toBe(2);
    expect(state.target).toBe(1);
    expect(state.battingTeamId).toBe('BLR');
    expect(state.bowlingTeamId).toBe('MUM');
    expect(state.lastSeq).toBe(10);
  });

  it('preserves final score, innings identity, and cycleId on terminal balls', () => {
    const start = createInitialMatchState();
    const firstInnings = playBalls(start, [
      buildOutcome('six'),
      ...Array.from({ length: 10 }, () => buildOutcome('wicket', 'bowled')),
    ]);
    const innsEndBall = firstInnings.events[10];
    expect(innsEndBall.innings).toBe(1);
    expect(innsEndBall.cycleId).toBe('demo-c1');
    expect(innsEndBall.resultingScore).toBe(6);
    expect(innsEndBall.resultingWickets).toBe(10);
    expect(innsEndBall.inningsCompleted).toBe(true);
    expect(innsEndBall.matchCompleted).toBe(false);

    const chaseWin = applyDelivery(firstInnings.state, buildOutcome('four'));
    const chaseMidBall = chaseWin.ballEvent;
    expect(chaseMidBall.innings).toBe(2);
    expect(chaseMidBall.cycleId).toBe('demo-c1');
    expect(chaseMidBall.resultingScore).toBe(4);
    expect(chaseMidBall.matchCompleted).toBe(false);

    const finalWin = applyDelivery(chaseWin.nextState, buildOutcome('four'));
    expect(finalWin.ballEvent.innings).toBe(2);
    expect(finalWin.ballEvent.cycleId).toBe('demo-c1');
    expect(finalWin.ballEvent.resultingScore).toBe(8);
    expect(finalWin.ballEvent.inningsCompleted).toBe(true);
    expect(finalWin.ballEvent.matchCompleted).toBe(true);
    expect(finalWin.nextState.cycleId).toBe('demo-c2');
    expect(finalWin.nextState.innings).toBe(1);
  });

  it('handles win by wickets and immediately loops into next cycle keeping seq', () => {
    const start = createInitialMatchState();
    const afterFirst = playBalls(start, [
      buildOutcome('four'),
      ...Array.from({ length: 10 }, () => buildOutcome('wicket', 'bowled')),
    ]).state;
    expect(afterFirst.innings).toBe(2);
    expect(afterFirst.target).toBe(5);

    const chase = applyDelivery(afterFirst, buildOutcome('six'));
    expect(chase.transition.type).toBe('match_complete_next_cycle');
    expect(chase.transition.matchResult.outcome).toBe('wickets');
    expect(chase.transition.matchResult.winnerTeamId).toBe('BLR');
    expect(chase.transition.matchResult.margin).toBe(10);
    expect(chase.nextState.cycleNumber).toBe(2);
    expect(chase.nextState.cycleId).toBe('demo-c2');
    expect(chase.nextState.innings).toBe(1);
    expect(chase.nextState.lastSeq).toBe(12);
    expect(chase.nextState.startingBattingTeamId).toBe('BLR');
  });

  it('handles win by runs', () => {
    const start = createInitialMatchState();
    const afterFirst = playBalls(start, [
      buildOutcome('six'),
      ...Array.from({ length: 10 }, () => buildOutcome('wicket', 'lbw')),
    ]).state;

    const afterSecond = playBalls(
      afterFirst,
      Array.from({ length: 10 }, () => buildOutcome('wicket', 'bowled'))
    );

    expect(afterSecond.transitions[9].type).toBe('match_complete_next_cycle');
    expect(afterSecond.transitions[9].matchResult.outcome).toBe('runs');
    expect(afterSecond.transitions[9].matchResult.winnerTeamId).toBe('MUM');
    expect(afterSecond.transitions[9].matchResult.margin).toBe(6);
  });

  it('handles tied match cleanly', () => {
    const start = createInitialMatchState();
    const afterFirst = playBalls(start, [
      buildOutcome('four'),
      ...Array.from({ length: 10 }, () => buildOutcome('wicket', 'stumped')),
    ]).state;

    const afterSecond = playBalls(afterFirst, [
      buildOutcome('four'),
      ...Array.from({ length: 10 }, () => buildOutcome('wicket', 'caught')),
    ]);

    expect(afterSecond.transitions[10].type).toBe('match_complete_next_cycle');
    expect(afterSecond.transitions[10].matchResult.outcome).toBe('tie');
    expect(afterSecond.transitions[10].matchResult.winnerTeamId).toBeNull();
  });
});

describe('Invariant-based multi-match simulation checks', () => {
  it('maintains strict cricket invariants across 4 full simulated matches', () => {
    const rng = createSeededRng(20261222);
    let state = createInitialMatchState();
    let prevSeq = 0;
    let cyclesCompleted = 0;

    let safety = 0;
    while (cyclesCompleted < 4 && safety < 2500) {
      safety += 1;
      const outcome = generateDeliveryOutcome(state, rng);
      const { nextState, ballEvent, transition } = applyDelivery(state, outcome);

      // Sequence strictly increases
      expect(ballEvent.seq).toBe(prevSeq + 1);
      prevSeq = ballEvent.seq;

      // Post-delivery state invariants
      expect(ballEvent.resultingWickets).toBeLessThanOrEqual(MAX_WICKETS);
      expect(ballEvent.resultingLegalBalls).toBeLessThanOrEqual(MAX_LEGAL_BALLS);
      expect(ballEvent.totalRuns).toBe(ballEvent.batterRuns + ballEvent.extraRuns);

      // Team runs === batter runs + extras inside active innings
      if (transition.type === 'none') {
        const sumBatterRuns = nextState.battingStats.reduce((s, b) => s + b.runs, 0);
        const sumBowlerRuns = nextState.bowlingStats.reduce((s, b) => s + b.runsConceded, 0);
        const sumBatterBalls = nextState.battingStats.reduce((s, b) => s + b.balls, 0);
        const sumBowlerBalls = nextState.bowlingStats.reduce((s, b) => s + b.legalBalls, 0);

        expect(nextState.totalRuns).toBe(sumBatterRuns + nextState.extras.total);
        expect(nextState.totalRuns).toBe(sumBowlerRuns);
        // Standard cricket scoring invariant: batters face legal balls + no-balls (not wides)
        expect(sumBatterBalls).toBe(nextState.legalBalls + nextState.extras.noBalls);
        expect(nextState.legalBalls).toBe(sumBowlerBalls);
        expect(nextState.strikerId).not.toBe(nextState.nonStrikerId);
      }

      if (transition.type === 'match_complete_next_cycle') {
        cyclesCompleted += 1;
      }

      state = nextState;
    }

    expect(cyclesCompleted).toBe(4);
  });
});
