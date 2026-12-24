import {
  DELIVERY_TYPES,
  SUPPORTED_WICKET_TYPES,
} from './cricketConstants.js';

/**
 * Weighted outcome table for realistic T20 scoring (~8–9 RPO, ~6–7 wickets/20 ov).
 * When `isFreeHit` is true, wicket probability is folded cleanly into dots/singles.
 */
const NORMAL_WEIGHTS = Object.freeze([
  { type: DELIVERY_TYPES.DOT, weight: 28 },
  { type: DELIVERY_TYPES.SINGLE, weight: 32 },
  { type: DELIVERY_TYPES.DOUBLE, weight: 10 },
  { type: DELIVERY_TYPES.TRIPLE, weight: 1 },
  { type: DELIVERY_TYPES.FOUR, weight: 11 },
  { type: DELIVERY_TYPES.SIX, weight: 5 },
  { type: DELIVERY_TYPES.WIDE, weight: 4 },
  { type: DELIVERY_TYPES.NO_BALL, weight: 2 },
  { type: DELIVERY_TYPES.WICKET, weight: 7 },
]);

const WICKET_TYPE_WEIGHTS = Object.freeze([
  { wicketType: 'caught', weight: 50 },
  { wicketType: 'bowled', weight: 28 },
  { wicketType: 'lbw', weight: 14 },
  { wicketType: 'stumped', weight: 8 },
]);

function pickWeighted(items, rng) {
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  const roll = rng() * totalWeight;
  let cumulative = 0;

  for (const item of items) {
    cumulative += item.weight;
    if (roll < cumulative) {
      return item;
    }
  }
  return items[items.length - 1];
}

/**
 * Converts a delivery type into a normalized, explicit outcome descriptor.
 */
export function buildOutcome(type, wicketType = null) {
  switch (type) {
    case DELIVERY_TYPES.DOT:
      return { type, batterRuns: 0, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.SINGLE:
      return { type, batterRuns: 1, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.DOUBLE:
      return { type, batterRuns: 2, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.TRIPLE:
      return { type, batterRuns: 3, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.FOUR:
      return { type, batterRuns: 4, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.SIX:
      return { type, batterRuns: 6, extraRuns: 0, extraType: null, legalBall: true, wicket: false, wicketType: null };
    case DELIVERY_TYPES.WIDE:
      return { type, batterRuns: 0, extraRuns: 1, extraType: 'wide', legalBall: false, wicket: false, wicketType: null };
    case DELIVERY_TYPES.NO_BALL:
      return { type, batterRuns: 0, extraRuns: 1, extraType: 'no_ball', legalBall: false, wicket: false, wicketType: null };
    case DELIVERY_TYPES.WICKET: {
      const resolvedWicket = SUPPORTED_WICKET_TYPES.includes(wicketType)
        ? wicketType
        : 'bowled';
      return { type, batterRuns: 0, extraRuns: 0, extraType: null, legalBall: true, wicket: true, wicketType: resolvedWicket };
    }
    default:
      throw new Error(`Unsupported delivery type: ${type}`);
  }
}

/**
 * Generates the next plausible delivery outcome using an injectable RNG.
 * Never generates ordinary wickets on a free hit or on extras.
 */
export function generateDeliveryOutcome(matchState, rng = Math.random) {
  const isFreeHit = Boolean(matchState?.isFreeHit);
  const pool = isFreeHit
    ? NORMAL_WEIGHTS.filter((item) => item.type !== DELIVERY_TYPES.WICKET)
    : NORMAL_WEIGHTS;

  const picked = pickWeighted(pool, rng);

  if (picked.type === DELIVERY_TYPES.WICKET) {
    const pickedWicket = pickWeighted(WICKET_TYPE_WEIGHTS, rng);
    return buildOutcome(DELIVERY_TYPES.WICKET, pickedWicket.wicketType);
  }

  return buildOutcome(picked.type);
}
