import mongoose from 'mongoose';

const batterStatSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    name: { type: String, required: true },
    role: { type: String, required: true },
    battingOrder: { type: Number, required: true },
    runs: { type: Number, default: 0 },
    balls: { type: Number, default: 0 },
    fours: { type: Number, default: 0 },
    sixes: { type: Number, default: 0 },
    isOut: { type: Boolean, default: false },
    dismissalType: { type: String, default: null },
    dismissedByBowlerId: { type: String, default: null },
  },
  { _id: false }
);

const bowlerStatSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    name: { type: String, required: true },
    legalBalls: { type: Number, default: 0 },
    runsConceded: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    maidens: { type: Number, default: 0 },
  },
  { _id: false }
);

const fallOfWicketSchema = new mongoose.Schema(
  {
    wicketNumber: { type: Number, required: true },
    playerId: { type: String, required: true },
    playerName: { type: String, required: true },
    score: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
    bowlerId: { type: String, required: true },
  },
  { _id: false }
);

const overSummarySchema = new mongoose.Schema(
  {
    cycleId: { type: String, required: false },
    innings: { type: Number, required: false },
    overNumber: { type: Number, required: true },
    overIndex: { type: Number, required: false },
    bowlerId: { type: String, required: true },
    runs: { type: Number, required: true },
    batterRuns: { type: Number, default: 0 },
    extraRuns: { type: Number, default: 0 },
    wides: { type: Number, default: 0 },
    noBalls: { type: Number, default: 0 },
    wickets: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
  },
  { _id: false }
);

const recentDeliverySchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true },
    label: { type: String, required: true },
    type: { type: String, required: true },
    spoken: { type: String, required: true },
    over: { type: String, required: true },
    innings: { type: Number, required: true },
  },
  { _id: false }
);

const inningsSummarySchema = new mongoose.Schema(
  {
    innings: { type: Number, required: true },
    teamId: { type: String, required: true },
    bowlingTeamId: { type: String, required: true },
    totalRuns: { type: Number, required: true },
    wickets: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
    extras: {
      wides: { type: Number, default: 0 },
      noBalls: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    battingStats: { type: [batterStatSchema], default: [] },
    bowlingStats: { type: [bowlerStatSchema], default: [] },
    fallOfWickets: { type: [fallOfWicketSchema], default: [] },
    overHistory: { type: [overSummarySchema], default: [] },
  },
  { _id: false }
);

const matchResultSchema = new mongoose.Schema(
  {
    cycleId: { type: String, required: true },
    outcome: { type: String, enum: ['runs', 'wickets', 'tie'], required: true },
    winnerTeamId: { type: String, default: null },
    margin: { type: Number, required: true },
    summary: { type: String, required: true },
    firstInningsScore: { type: String, required: true },
    secondInningsScore: { type: String, required: true },
    completedAt: { type: String, required: true },
  },
  { _id: false }
);

/**
 * Persistent Match aggregate model.
 * Uses stable public `matchId` (e.g. "demo") regardless of MongoDB `_id`.
 * Embeds the active innings batting/bowling statistics as a single source of
 * truth for atomic updates inside a MongoDB transaction.
 */
const matchSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    tournament: { type: String, required: true },
    matchLabel: { type: String, required: true },
    venue: { type: String, required: true },
    status: {
      type: String,
      enum: ['live_simulation', 'paused', 'completed'],
      default: 'live_simulation',
    },
    cycleNumber: { type: Number, required: true, min: 1 },
    cycleId: { type: String, required: true },
    startingBattingTeamId: { type: String, required: true },
    lastSeq: { type: Number, required: true, default: 0, min: 0 },
    // Persisted one-time activation boundary for async AI commentary (M6).
    // Pre-M6 historical balls below this seq are deliberately excluded, while
    // every eligible post-activation ball survives server restarts without abandonment.
    commentaryActivationSeq: { type: Number, default: null, min: 1 },
    // Persisted Groq rate-limit cooldown + provider tag so restarts/sleep cycles
    // honor Groq Retry-After windows without letting stale legacy-provider cooldowns block Groq.
    commentaryCooldownUntil: { type: Date, default: null },
    commentaryCooldownProvider: { type: String, default: null },
    // Persisted rolling 24h background commentary request counter so restarts
    // cannot reset `AI_COMMENTARY_MAX_RPD` and exhaust interactive quota.
    commentaryDailyUsage: {
      windowStart: { type: Date, default: null },
      count: { type: Number, default: 0, min: 0 },
    },

    innings: { type: Number, enum: [1, 2], required: true },
    battingTeamId: { type: String, required: true },
    bowlingTeamId: { type: String, required: true },
    strikerId: { type: String, required: true },
    nonStrikerId: { type: String, required: true },
    nextBatterIndex: { type: Number, required: true, default: 2 },
    currentBowlerId: { type: String, required: true },
    previousBowlerId: { type: String, default: null },

    totalRuns: { type: Number, required: true, default: 0, min: 0 },
    wickets: { type: Number, required: true, default: 0, min: 0, max: 10 },
    legalBalls: { type: Number, required: true, default: 0, min: 0, max: 120 },
    currentOverRuns: { type: Number, required: true, default: 0, min: 0 },
    currentOverBatterRuns: { type: Number, required: true, default: 0, min: 0 },
    currentOverExtraRuns: { type: Number, required: true, default: 0, min: 0 },
    currentOverWides: { type: Number, required: true, default: 0, min: 0 },
    currentOverNoBalls: { type: Number, required: true, default: 0, min: 0 },
    currentOverLegalBalls: { type: Number, required: true, default: 0, min: 0, max: 6 },
    currentOverWickets: { type: Number, required: true, default: 0, min: 0 },
    isFreeHit: { type: Boolean, required: true, default: false },
    target: { type: Number, default: null },

    extras: {
      wides: { type: Number, default: 0 },
      noBalls: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    partnership: {
      runs: { type: Number, default: 0 },
      balls: { type: Number, default: 0 },
      batterIds: { type: [String], default: [] },
    },

    battingStats: { type: [batterStatSchema], default: [] },
    bowlingStats: { type: [bowlerStatSchema], default: [] },
    fallOfWickets: { type: [fallOfWicketSchema], default: [] },
    overHistory: { type: [overSummarySchema], default: [] },
    recentDeliveries: { type: [recentDeliverySchema], default: [] },

    firstInningsSummary: { type: inningsSummarySchema, default: null },
    lastMatchResult: { type: matchResultSchema, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const Match = mongoose.model('Match', matchSchema);
