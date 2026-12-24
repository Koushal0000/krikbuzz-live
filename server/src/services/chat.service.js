import mongoose from 'mongoose';
import { moderateChatMessage } from '../ai/moderationService.js';
import { getEnv } from '../config/env.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { Match } from '../models/Match.js';
import { AppError } from '../utils/errors.js';
import {
  DEFAULT_CHAT_PAGE_LIMIT,
  decodeChatCursor,
  encodeChatCursor,
} from '../validators/chat.validators.js';
import { defaultChatLimiter } from './chatRateLimiter.js';
import { matchEventBus } from './matchEventBus.js';

export function serializeChatMessage(doc, senderName) {
  const m = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const id = String(m._id);
  const createdAt =
    m.createdAt instanceof Date
      ? m.createdAt.toISOString()
      : m.createdAt
      ? new Date(m.createdAt).toISOString()
      : new Date().toISOString();

  return {
    id,
    matchId: m.matchId,
    text: m.text,
    sender: {
      id: String(m.userId),
      name: senderName || m.senderName || 'Cricket Fan',
    },
    createdAt,
    cursor: encodeChatCursor({ createdAt, _id: id }),
  };
}

/**
 * Full non-blocking fan chat submission pipeline:
 *   1. Match existence check (404)
 *   2. Synchronous sliding-window rate limit: 5 attempts / 10s / user / match (429 + Retry-After)
 *   3. Genuine LLM moderation (fails closed with 503 on outage/timeout/malformed)
 *   4. Reject abusive messages with HTTP 422 (NEVER persisted, NEVER broadcast)
 *   5. Persist approved message in MongoDB (never acquires `withMatchLock`!)
 *   6. Broadcast canonical `{ type: "chat", matchId, message }` strictly post-commit
 *   7. Return persisted message (`201`)
 */
export async function submitChatMessage({
  userId,
  userName,
  matchId,
  text,
  limiter = defaultChatLimiter,
  now = Date.now(),
}) {
  const matchExists = await Match.exists({ matchId });
  if (!matchExists) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const env = getEnv();
  // Keep runtime limiter thresholds synced with env configuration
  if (limiter === defaultChatLimiter) {
    limiter.maxAttempts = env.CHAT_RATE_LIMIT_MAX || 5;
    limiter.windowMs = env.CHAT_RATE_LIMIT_WINDOW_MS || 10000;
  }

  // Enforce BEFORE calling the external LLM to prevent quota abuse
  const rate = limiter.consume(String(userId), matchId, now);
  if (!rate.allowed) {
    const err = new AppError(
      'Rate limit exceeded. Maximum 5 chat messages per 10 seconds.',
      429,
      'CHAT_RATE_LIMITED'
    );
    err.retryAfterSeconds = rate.retryAfterSeconds;
    throw err;
  }

  // Non-blocking external moderation — intentionally OUTSIDE match simulation lock
  // and MongoDB transactions so cricket scoring is never delayed by AI latency.
  const decision = await moderateChatMessage(text);

  if (!decision.allowed) {
    throw new AppError(
      decision.reason || 'Your message was blocked by moderation for unsafe content.',
      422,
      'MODERATION_REJECTED',
      [{ category: decision.category, reason: decision.reason }]
    );
  }

  const created = await ChatMessage.create({
    matchId,
    userId: new mongoose.Types.ObjectId(userId),
    text,
    moderationStatus: 'approved',
    moderationProvider: decision.provider,
    moderationModel: decision.model,
    moderationVersion: decision.version,
  });

  const message = serializeChatMessage(created, userName);

  // Broadcast strictly AFTER MongoDB write succeeds — never increments Ball.seq
  matchEventBus.publishRealtime(matchId, {
    type: 'chat',
    matchId,
    message,
  });

  return {
    message,
    moderation: {
      status: 'approved',
      category: 'safe',
      latencyMs: decision.latencyMs,
    },
  };
}

/**
 * Retrieves bounded, approved chat history using stable compound `(createdAt, _id)`
 * cursors. Always returns messages in ascending chronological order.
 * Strictly projects only `users.name` (never `email`, `passwordHash`, or `role`).
 */
export async function getChatHistory({
  matchId,
  limit = DEFAULT_CHAT_PAGE_LIMIT,
  before = null,
  after = null,
}) {
  const matchExists = await Match.exists({ matchId });
  if (!matchExists) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  if (before && after) {
    throw new AppError(
      'Provide either "before" or "after" cursor, not both.',
      400,
      'INVALID_CURSOR'
    );
  }

  const matchFilter = { matchId, moderationStatus: 'approved' };
  let sortOrder = { createdAt: -1, _id: -1 };
  let reverseResult = true;

  if (before) {
    const decoded = decodeChatCursor(before);
    if (!decoded) {
      throw new AppError('Invalid "before" pagination cursor.', 400, 'INVALID_CURSOR');
    }
    matchFilter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded._id } },
    ];
    sortOrder = { createdAt: -1, _id: -1 };
    reverseResult = true;
  } else if (after) {
    const decoded = decodeChatCursor(after);
    if (!decoded) {
      throw new AppError('Invalid "after" pagination cursor.', 400, 'INVALID_CURSOR');
    }
    matchFilter.$or = [
      { createdAt: { $gt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $gt: decoded._id } },
    ];
    sortOrder = { createdAt: 1, _id: 1 };
    reverseResult = false;
  }

  const docs = await ChatMessage.aggregate([
    { $match: matchFilter },
    { $sort: sortOrder },
    { $limit: limit + 1 },
    {
      $lookup: {
        from: 'users',
        localField: 'userId',
        foreignField: '_id',
        as: 'user',
        pipeline: [{ $project: { name: 1 } }],
      },
    },
    {
      $addFields: {
        senderName: {
          $ifNull: [{ $arrayElemAt: ['$user.name', 0] }, 'Cricket Fan'],
        },
      },
    },
    { $project: { user: 0 } },
  ]);

  const hasMore = docs.length > limit;
  const trimmed = hasMore ? docs.slice(0, limit) : docs;
  const ordered = reverseResult ? trimmed.reverse() : trimmed;

  const messages = ordered.map((doc) => serializeChatMessage(doc, doc.senderName));

  return {
    matchId,
    messages,
    hasOlder: before ? hasMore : !after ? hasMore : false,
    hasNewer: after ? hasMore : false,
    oldestCursor: messages.length > 0 ? messages[0].cursor : null,
    newestCursor: messages.length > 0 ? messages[messages.length - 1].cursor : null,
  };
}
