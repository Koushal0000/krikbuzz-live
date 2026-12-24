import mongoose from 'mongoose';
import { z } from 'zod';

export const MAX_CHAT_MESSAGE_LENGTH = 300;
export const DEFAULT_CHAT_PAGE_LIMIT = 50;
export const MAX_CHAT_PAGE_LIMIT = 100;

/**
 * Strict chat submission schema.
 * Accepts full Unicode, emojis, Hindi/Telugu/Hinglish text.
 * Rejects empty/whitespace-only, >300 chars, non-strings, and mass-assignment fields.
 */
export const createChatMessageSchema = z
  .object({
    text: z
      .string({ required_error: 'Message text is required.' })
      .trim()
      .min(1, 'Message cannot be empty.')
      .max(MAX_CHAT_MESSAGE_LENGTH, `Message cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters.`),
  })
  .strict();

export const chatHistoryQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Number(v))
    .refine(
      (n) => Number.isSafeInteger(n) && n >= 1 && n <= MAX_CHAT_PAGE_LIMIT,
      { message: `limit must be between 1 and ${MAX_CHAT_PAGE_LIMIT}` }
    )
    .optional(),
  before: z.string().min(1).max(200).optional(),
  after: z.string().min(1).max(200).optional(),
});

/**
 * Encodes a stable compound `(createdAt, _id)` cursor as base64url JSON.
 * Completely independent of `Ball.seq` and deterministic on identical timestamps.
 */
export function encodeChatCursor(doc) {
  if (!doc) return null;
  const ts = doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt);
  const id = String(doc._id || doc.id);
  return Buffer.from(JSON.stringify({ ts, id }), 'utf8').toString('base64url');
}

export function decodeChatCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const tsDate = new Date(parsed?.ts);
    if (
      !parsed ||
      Number.isNaN(tsDate.getTime()) ||
      typeof parsed.id !== 'string' ||
      !mongoose.Types.ObjectId.isValid(parsed.id)
    ) {
      return null;
    }
    return {
      createdAt: tsDate,
      _id: new mongoose.Types.ObjectId(parsed.id),
    };
  } catch {
    return null;
  }
}
