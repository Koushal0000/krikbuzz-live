import mongoose from 'mongoose';

/**
 * Persistent append-only Ball event log.
 * Unique compound index `{ matchId: 1, seq: 1 }` guarantees strict monotonic
 * uniqueness across innings, match cycles, and server restarts, and directly
 * serves `GET /api/matches/:id/balls?since=<seq>` replay queries.
 */
const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 0, max: 19 },
    ballInOver: { type: Number, required: true, min: 1, max: 6 },
    legalBall: { type: Boolean, required: true },

    battingTeamId: { type: String, required: true },
    bowlingTeamId: { type: String, required: true },
    strikerId: { type: String, required: true },
    nonStrikerId: { type: String, required: true },
    bowlerId: { type: String, required: true },

    batterRuns: { type: Number, required: true, min: 0, max: 6 },
    extraRuns: { type: Number, required: true, min: 0, max: 1 },
    extraType: { type: String, enum: ['wide', 'no_ball', null], default: null },
    totalRuns: { type: Number, required: true, min: 0, max: 6 },

    wicket: { type: Boolean, required: true, default: false },
    wicketType: {
      type: String,
      enum: ['bowled', 'caught', 'lbw', 'stumped', null],
      default: null,
    },
    dismissedPlayerId: { type: String, default: null },
    isFreeHitBall: { type: Boolean, required: true, default: false },

    resultingScore: { type: Number, required: true, min: 0 },
    resultingWickets: { type: Number, required: true, min: 0, max: 10 },
    resultingLegalBalls: { type: Number, required: true, min: 0, max: 120 },
    resultingRunRate: { type: Number, required: false, default: 0 },
    resultingIsFreeHit: { type: Boolean, required: false, default: false },
    resultingExtras: {
      wides: { type: Number, default: 0 },
      noBalls: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },

    overCompleted: { type: Boolean, required: false, default: false },
    completedOver: {
      type: new mongoose.Schema(
        {
          cycleId: { type: String, required: true },
          innings: { type: Number, required: true },
          overNumber: { type: Number, required: true },
          overIndex: { type: Number, required: true },
          bowlerId: { type: String, required: true },
          runs: { type: Number, required: true },
          batterRuns: { type: Number, required: true },
          extraRuns: { type: Number, required: true },
          wides: { type: Number, required: true },
          noBalls: { type: Number, required: true },
          wickets: { type: Number, required: true },
          legalBalls: { type: Number, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    inningsCompleted: { type: Boolean, required: false, default: false },
    matchCompleted: { type: Boolean, required: false, default: false },

    timestamp: { type: Date, required: true, default: Date.now },
    commentary: { type: String, default: null },
    factualCommentary: { type: String, default: null },
    aiCommentary: { type: String, default: null },
    commentaryStatus: {
      type: String,
      enum: [
        'pending',
        'processing',
        'completed',
        'ready',
        'retryable_failed',
        'permanently_failed',
        'failed',
      ],
      default: 'pending',
    },
    commentarySource: {
      type: String,
      enum: ['deterministic', 'ai'],
      default: 'deterministic',
    },
    commentaryGeneratedAt: { type: Date, default: null },
    commentaryProvider: { type: String, default: null },
    commentaryModel: { type: String, default: null },
    commentaryAttempts: { type: Number, default: 0, min: 0 },
    commentaryNextAttemptAt: { type: Date, default: null },
    commentaryClaimedAt: { type: Date, default: null },
    commentaryClaimToken: { type: String, default: null },
    commentaryErrorCode: { type: String, default: null },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

// Single lean compound index covering both ascending replay and descending recent reads.
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

// Partial index ONLY for active commentary work — zero index bloat for completed balls!
ballSchema.index(
  { matchId: 1, commentaryStatus: 1, commentaryNextAttemptAt: 1, seq: 1 },
  {
    name: 'commentary_work_queue',
    partialFilterExpression: {
      commentaryStatus: { $in: ['pending', 'retryable_failed', 'processing'] },
    },
  }
);

export const Ball = mongoose.model('Ball', ballSchema);
