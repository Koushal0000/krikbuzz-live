import { z } from 'zod';

export const matchIdParamSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, 'Match ID is required.')
    .max(40, 'Match ID is too long.')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Match ID contains invalid characters.'),
});

/**
 * Validates `since` query parameter as a non-negative safe integer.
 * When omitted, defaults to 0 so replay returns every ball with seq > 0.
 */
export const replayQuerySchema = z.object({
  since: z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') {
        return 0;
      }
      if (!/^\d+$/.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Query parameter "since" must be a non-negative integer.',
        });
        return z.NEVER;
      }
      const parsed = Number(val);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Query parameter "since" must be a valid safe integer.',
        });
        return z.NEVER;
      }
      return parsed;
    }),
});

export const recentBallsQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') {
        return 30;
      }
      if (!/^\d+$/.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Query parameter "limit" must be a positive integer.',
        });
        return z.NEVER;
      }
      const parsed = Number(val);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Query parameter "limit" must be between 1 and 100.',
        });
        return z.NEVER;
      }
      return parsed;
    }),
});
