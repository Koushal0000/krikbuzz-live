import { z } from 'zod';
import { MAX_OVERS_PER_INNINGS, PREDICTION_BUCKETS } from '../cricket/predictionEngine.js';

/**
 * Strict prediction submission schema.
 * Rejects unknown fields (`userId`, `pointsAwarded`, `status`, `actualRuns`, etc.)
 * to prevent mass-assignment or client score tampering.
 */
export const createPredictionSchema = z
  .object({
    innings: z.number().int().min(1).max(2),
    over: z.number().int().min(1).max(MAX_OVERS_PER_INNINGS),
    bucket: z.enum(PREDICTION_BUCKETS),
    cycleId: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const leaderboardQuerySchema = z.object({
  scope: z.enum(['all', 'cycle']).default('all'),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 1 && n <= 100, {
      message: 'limit must be between 1 and 100',
    })
    .optional(),
});
