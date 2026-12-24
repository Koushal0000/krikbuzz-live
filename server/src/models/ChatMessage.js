import mongoose from 'mongoose';

/**
 * Persistent public Fan Chat message model.
 *
 * Security & privacy invariants:
 *   - ONLY moderation-approved messages are persisted in this collection.
 *   - Rejected abusive content is NEVER stored in the public chat collection.
 *   - Uses its own compound `(createdAt, _id)` cursor — NEVER increments `Ball.seq`.
 */
const chatMessageSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    moderationStatus: {
      type: String,
      enum: ['approved'],
      default: 'approved',
      required: true,
    },
    moderationProvider: {
      type: String,
      required: true,
      trim: true,
    },
    moderationModel: {
      type: String,
      required: true,
      trim: true,
    },
    moderationVersion: {
      type: String,
      default: 'v1',
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Primary index serving bounded reverse-chronological history & cursor pagination
chatMessageSchema.index(
  { matchId: 1, createdAt: -1, _id: -1 },
  { name: 'match_chat_cursor' }
);

// Supports per-user audit / history queries if needed
chatMessageSchema.index(
  { userId: 1, matchId: 1, createdAt: -1 },
  { name: 'user_match_chat' }
);

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
