import mongoose from 'mongoose';
import { MAX_OVERS_PER_INNINGS, PREDICTION_BUCKETS } from '../cricket/predictionEngine.js';

/**
 * Persistent Over Prediction model.
 *
 * Status lifecycle:
 *   pending -> settled   (target over completed 6 legal balls; pointsAwarded in {0, 3, 10})
 *   pending -> void      (innings ended before target over completed; pointsAwarded = 0)
 *
 * Cycle isolation:
 *   `cycleId` is resolved strictly on the server so predictions from cycle 1
 *   never collide with or settle against deliveries from cycle 2.
 */
const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    cycleId: {
      type: String,
      required: true,
      trim: true,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    over: {
      type: Number,
      min: 1,
      max: MAX_OVERS_PER_INNINGS,
      required: true,
    },
    bucket: {
      type: String,
      enum: PREDICTION_BUCKETS,
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'settled', 'void'],
      default: 'pending',
      required: true,
    },
    actualRuns: {
      type: Number,
      default: null,
      min: 0,
    },
    actualBucket: {
      type: String,
      enum: [...PREDICTION_BUCKETS, null],
      default: null,
    },
    pointsAwarded: {
      type: Number,
      enum: [0, 3, 10],
      default: 0,
      required: true,
    },
    voidReason: {
      type: String,
      default: null,
    },
    settlementSeq: {
      type: Number,
      default: null,
    },
    settledAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Enforces strictly ONE prediction per fan per over per match cycle even under
// simultaneous duplicate requests.
predictionSchema.index(
  { userId: 1, matchId: 1, cycleId: 1, innings: 1, over: 1 },
  { unique: true, name: 'unique_user_match_cycle_innings_over' }
);

// Fast lookup of pending predictions when an over completes or innings ends.
predictionSchema.index(
  { matchId: 1, cycleId: 1, innings: 1, over: 1, status: 1 },
  { name: 'settlement_lookup' }
);

// Fast leaderboard aggregation over settled predictions.
predictionSchema.index(
  { matchId: 1, status: 1, userId: 1 },
  { name: 'leaderboard_lookup' }
);

// Fast personal history lookup for authenticated users.
predictionSchema.index(
  { userId: 1, matchId: 1, createdAt: -1 },
  { name: 'user_match_history' }
);

export const Prediction = mongoose.model('Prediction', predictionSchema);
