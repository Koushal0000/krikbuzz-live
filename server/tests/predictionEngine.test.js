import { describe, expect, it } from 'vitest';
import {
  getBucketForRuns,
  getPredictionWindow,
  hasCurrentOverStarted,
  scorePrediction,
  validatePredictionTarget,
} from '../src/cricket/predictionEngine.js';

function makeState(overrides = {}) {
  return {
    matchId: 'demo',
    cycleId: 'demo-c1',
    status: 'live_simulation',
    innings: 1,
    wickets: 0,
    legalBalls: 0,
    currentOverLegalBalls: 0,
    currentOverWides: 0,
    currentOverNoBalls: 0,
    currentOverRuns: 0,
    currentOverExtraRuns: 0,
    ...overrides,
  };
}

describe('predictionEngine — bucket boundaries', () => {
  it('maps boundary values 0, 5, 6, 10, 11+ accurately', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(36)).toBe('11+');
  });

  it('throws on invalid negative or non-numeric runs', () => {
    expect(() => getBucketForRuns(-1)).toThrow();
    expect(() => getBucketForRuns(Number.NaN)).toThrow();
  });
});

describe('predictionEngine — all 9 prediction vs actual combinations', () => {
  const cases = [
    // Exact matches = 10 pts
    { predicted: '0-5', actualRuns: 4, expectedBucket: '0-5', expectedPts: 10, outcome: 'exact' },
    { predicted: '6-10', actualRuns: 8, expectedBucket: '6-10', expectedPts: 10, outcome: 'exact' },
    { predicted: '11+', actualRuns: 15, expectedBucket: '11+', expectedPts: 10, outcome: 'exact' },
    // Adjacent = 3 pts
    { predicted: '0-5', actualRuns: 6, expectedBucket: '6-10', expectedPts: 3, outcome: 'adjacent' },
    { predicted: '6-10', actualRuns: 5, expectedBucket: '0-5', expectedPts: 3, outcome: 'adjacent' },
    { predicted: '6-10', actualRuns: 11, expectedBucket: '11+', expectedPts: 3, outcome: 'adjacent' },
    { predicted: '11+', actualRuns: 10, expectedBucket: '6-10', expectedPts: 3, outcome: 'adjacent' },
    // Non-adjacent = 0 pts
    { predicted: '0-5', actualRuns: 11, expectedBucket: '11+', expectedPts: 0, outcome: 'miss' },
    { predicted: '11+', actualRuns: 0, expectedBucket: '0-5', expectedPts: 0, outcome: 'miss' },
  ];

  for (const c of cases) {
    it(`${c.predicted} vs ${c.actualRuns} (${c.expectedBucket}) => ${c.expectedPts} pts (${c.outcome})`, () => {
      const result = scorePrediction(c.predicted, c.actualRuns);
      expect(result.actualBucket).toBe(c.expectedBucket);
      expect(result.pointsAwarded).toBe(c.expectedPts);
      expect(result.outcome).toBe(c.outcome);
    });
  }
});

describe('predictionEngine — over numbering, wides/no-balls & eligibility', () => {
  it('opens Over 1 before the very first delivery of an innings', () => {
    const win = getPredictionWindow(makeState());
    expect(win.open).toBe(true);
    expect(win.eligibleInnings).toBe(1);
    expect(win.eligibleOver).toBe(1);
    expect(win.lockedOver).toBeNull();
    expect(win.reason).toBe('OPENING_OVER_OPEN');
  });

  it('locks Over 1 immediately after a first-ball LEGAL delivery and opens Over 2', () => {
    const state = makeState({ legalBalls: 1, currentOverLegalBalls: 1, currentOverRuns: 0 });
    expect(hasCurrentOverStarted(state)).toBe(true);
    const win = getPredictionWindow(state);
    expect(win.open).toBe(true);
    expect(win.lockedOver).toBe(1);
    expect(win.eligibleOver).toBe(2);

    expect(validatePredictionTarget(state, { innings: 1, over: 1 })).toMatchObject({
      ok: false,
      status: 409,
      code: 'OVER_LOCKED',
    });
    expect(validatePredictionTarget(state, { innings: 1, over: 2 }).ok).toBe(true);
  });

  it('locks Over 7 immediately after a first-ball WIDE (even while legalBalls is still 36)', () => {
    const state = makeState({
      legalBalls: 36,
      currentOverLegalBalls: 0,
      currentOverWides: 1,
      currentOverExtraRuns: 1,
      currentOverRuns: 1,
    });
    expect(hasCurrentOverStarted(state)).toBe(true);
    const win = getPredictionWindow(state);
    expect(win.currentOverNumber).toBe(7);
    expect(win.lockedOver).toBe(7);
    expect(win.eligibleOver).toBe(8);
    expect(validatePredictionTarget(state, { innings: 1, over: 7 }).code).toBe('OVER_LOCKED');
  });

  it('locks Over 7 immediately after a first-ball NO-BALL (even while legalBalls is still 36)', () => {
    const state = makeState({
      legalBalls: 36,
      currentOverLegalBalls: 0,
      currentOverNoBalls: 1,
      currentOverExtraRuns: 1,
      currentOverRuns: 1,
    });
    expect(hasCurrentOverStarted(state)).toBe(true);
    expect(validatePredictionTarget(state, { innings: 1, over: 7 }).code).toBe('OVER_LOCKED');
    expect(validatePredictionTarget(state, { innings: 1, over: 8 }).ok).toBe(true);
  });

  it('keeps Over 7 open right after Over 6 finishes (before ball 7.1)', () => {
    const state = makeState({ legalBalls: 36 });
    const win = getPredictionWindow(state);
    expect(win.eligibleOver).toBe(7);
    expect(win.lockedOver).toBe(6);
    expect(validatePredictionTarget(state, { innings: 1, over: 6 }).code).toBe('OVER_COMPLETED');
    expect(validatePredictionTarget(state, { innings: 1, over: 7 }).ok).toBe(true);
    expect(validatePredictionTarget(state, { innings: 1, over: 8 }).code).toBe('OVER_NOT_YET_OPEN');
  });

  it('closes window once Over 20 starts (no Over 21)', () => {
    const state = makeState({ legalBalls: 115, currentOverLegalBalls: 1 });
    const win = getPredictionWindow(state);
    expect(win.open).toBe(false);
    expect(win.reason).toBe('FINAL_OVER_IN_PROGRESS');
    expect(validatePredictionTarget(state, { innings: 1, over: 20 }).code).toBe('OVER_LOCKED');
  });

  it('rejects stale cycle, ended innings, unstarted innings, and out-of-range overs', () => {
    const state = makeState({ innings: 2, cycleId: 'demo-c2', legalBalls: 6 });
    expect(
      validatePredictionTarget(state, { innings: 2, over: 2, cycleId: 'demo-c1' }).code
    ).toBe('STALE_CYCLE');
    expect(validatePredictionTarget(state, { innings: 1, over: 2 }).code).toBe('INNINGS_ENDED');
    expect(validatePredictionTarget(makeState({ innings: 1 }), { innings: 2, over: 1 }).code).toBe(
      'INNINGS_NOT_STARTED'
    );
    expect(validatePredictionTarget(state, { innings: 2, over: 0 }).code).toBe('OVER_OUT_OF_RANGE');
    expect(validatePredictionTarget(state, { innings: 2, over: 21 }).code).toBe('OVER_OUT_OF_RANGE');
  });
});
