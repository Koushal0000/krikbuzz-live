import mongoose from 'mongoose';

/**
 * Persistent AI-generated innings summary (exactly 3 concise factual highlights).
 * Unique compound index `{ matchId, cycleId, innings }` prevents duplicate
 * generation and cross-cycle contamination.
 */
const inningsSummarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, trim: true },
    cycleId: { type: String, required: true, trim: true },
    innings: { type: Number, enum: [1, 2], required: true },
    teamName: { type: String, required: true },
    scoreDisplay: { type: String, required: true },
    highlights: {
      type: [String],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length === 3,
        message: 'Innings summary must contain exactly 3 factual highlights.',
      },
    },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    source: { type: String, enum: ['ai'], default: 'ai' },
    generatedAt: { type: Date, default: Date.now },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

inningsSummarySchema.index(
  { matchId: 1, cycleId: 1, innings: 1 },
  { unique: true, name: 'unique_match_cycle_innings_summary' }
);

export const InningsSummary = mongoose.model('InningsSummary', inningsSummarySchema);
