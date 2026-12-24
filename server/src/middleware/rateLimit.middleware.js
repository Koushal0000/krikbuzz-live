import rateLimit from 'express-rate-limit';
import { getEnv } from '../config/env.js';

/**
 * Creates a rate limiter for sensitive authentication routes.
 * Limits repeated login/signup attempts per IP within a rolling window.
 */
export function createAuthRateLimiter() {
  const env = getEnv();

  return rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    message: {
      error: 'Too many authentication attempts. Please try again later.',
      code: 'RATE_LIMITED',
    },
  });
}

/**
 * Generous rate limiter for prediction submissions (60 req / min / IP) so
 * evaluation scripts and active fans pass effortlessly while blocking floods.
 */
export function createPredictionRateLimiter() {
  const env = getEnv();

  return rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    message: {
      error: 'Too many prediction requests. Please wait a moment.',
      code: 'RATE_LIMITED',
    },
  });
}

/**
 * Rate limiter for public Ask the Match Q&A (20 req / min / IP).
 */
export function createAskRateLimiter() {
  const env = getEnv();

  return rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    message: {
      error: 'Too many questions submitted. Please wait a moment before asking again.',
      code: 'RATE_LIMITED',
    },
  });
}
