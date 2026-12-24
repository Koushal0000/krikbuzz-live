/**
 * Per-(userId, matchId) sliding-window rate limiter for fan chat.
 *
 * Competition contract:
 *   Maximum 5 submission attempts per 10 seconds per authenticated fan per match.
 *
 * Concurrency & abuse properties:
 *   - Synchronous check-and-record inside single-threaded Node guarantees
 *     concurrent bursts cannot bypass the 5-request cap.
 *   - Counts ALL structurally valid submission attempts (including messages
 *     later rejected by moderation) to protect LLM provider quotas.
 *   - Periodic `.unref()` cleanup keeps memory strictly bounded.
 *
 * Scaling note:
 *   In a multi-instance deployment, replace this in-memory Map with a shared
 *   Redis sliding-window sorted set (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD`).
 */
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 10000;
const CLEANUP_INTERVAL_MS = 30000;
const MAX_TRACKED_KEYS = 50000;

export class SlidingWindowChatLimiter {
  constructor({
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    windowMs = DEFAULT_WINDOW_MS,
  } = {}) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.buckets = new Map();

    this.cleanupTimer = setInterval(() => this.pruneExpired(), CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  /**
   * Synchronously checks eligibility and consumes one slot if permitted.
   * Returns `{ allowed: true, remaining, retryAfterSeconds: 0 }` or
   * `{ allowed: false, remaining: 0, retryAfterSeconds }`.
   */
  consume(userId, matchId, now = Date.now()) {
    const key = `${matchId}:${userId}`;
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) || [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxAttempts) {
      this.buckets.set(key, active);
      const oldest = active[0];
      const waitMs = Math.max(1, oldest + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
      };
    }

    // Bound memory under extreme distinct-key churn
    if (!this.buckets.has(key) && this.buckets.size >= MAX_TRACKED_KEYS) {
      this.pruneExpired(now);
      if (this.buckets.size >= MAX_TRACKED_KEYS) {
        const oldestKey = this.buckets.keys().next().value;
        this.buckets.delete(oldestKey);
      }
    }

    active.push(now);
    this.buckets.set(key, active);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxAttempts - active.length),
      retryAfterSeconds: 0,
    };
  }

  pruneExpired(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }

  reset() {
    this.buckets.clear();
  }

  stop() {
    clearInterval(this.cleanupTimer);
  }
}

export const defaultChatLimiter = new SlidingWindowChatLimiter();
