/**
 * WebSocket protocol constants, upgrade validation, and control-message helpers.
 *
 * Competition contract:
 *   WS /ws?matchId=<id>&since=<seq>
 *   Every ball message contains { type: "ball", seq: <integer>, ... }
 *
 * Optional control messages (distinct `type` so they never collide with "ball"):
 *   - { type: "replay_complete", matchId, highWaterSeq, lastSentSeq, replayedCount, cursorAhead }
 *   - { type: "error", code, message, recoverable, latestSeq? }
 *
 * Reserved future message types (not emitted in Milestone 3):
 *   "chat", "leaderboard", "commentary", "innings_summary"
 */

export const WS_PATH = '/ws';
export const MAX_INBOUND_MESSAGE_BYTES = 1024;
export const DEFAULT_REPLAY_BATCH_SIZE = 200;
export const DEFAULT_MAX_PENDING_BUFFER = 500;
export const DEFAULT_MAX_BUFFERED_BYTES = 512 * 1024;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 25000;
export const DEFAULT_MAX_CONNECTIONS = 500;

export const WS_CLOSE_CODES = Object.freeze({
  NORMAL: 1000,
  GOING_AWAY: 1001,
  POLICY_VIOLATION: 1008,
  INTERNAL_ERROR: 1011,
  CURSOR_AHEAD: 4002,
  REPLAY_GAP: 4003,
  SLOW_CLIENT: 4008,
});

const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,40}$/;

/**
 * Validates WebSocket HTTP upgrade URL, query params (`matchId`, `since`),
 * and browser Origin header when present. Non-browser evaluation clients
 * without an Origin header are intentionally allowed.
 */
export function parseUpgradeRequest(req, allowedOrigins = []) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return { ok: false, status: 400, message: 'Malformed WebSocket request URL.' };
  }

  if (url.pathname !== WS_PATH) {
    return { ok: false, status: 404, message: `Unsupported WebSocket path: ${url.pathname}` };
  }

  // Enforce Origin allowlist strictly for browser requests that include Origin.
  const origin = req.headers?.origin;
  if (origin && Array.isArray(allowedOrigins) && allowedOrigins.length > 0) {
    if (!allowedOrigins.includes(origin)) {
      return { ok: false, status: 403, message: 'WebSocket origin is not allowed.' };
    }
  }

  const matchId = url.searchParams.get('matchId')?.trim() || '';
  if (!MATCH_ID_REGEX.test(matchId)) {
    return {
      ok: false,
      status: 400,
      message: 'Query parameter "matchId" is required and must be a valid identifier.',
    };
  }

  // When `since` is omitted, default to 0 so clients receive persisted deliveries
  // starting from seq > 0 (documented in ARCHITECTURE.md).
  const rawSince = url.searchParams.get('since');
  let since = 0;
  if (rawSince !== null && rawSince !== '') {
    if (!/^\d+$/.test(rawSince)) {
      return {
        ok: false,
        status: 400,
        message: 'Query parameter "since" must be a non-negative integer.',
      };
    }
    const parsed = Number(rawSince);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return {
        ok: false,
        status: 400,
        message: 'Query parameter "since" must be a valid safe integer.',
      };
    }
    since = parsed;
  }

  return { ok: true, matchId, since };
}

export function serializeControlMessage(type, payload = {}) {
  return JSON.stringify({
    type,
    ...payload,
  });
}

/**
 * Safely parses an inbound client WebSocket payload.
 * Clients cannot mutate match state over WebSocket; only safe control checks
 * (e.g. client ping) are accepted.
 */
export function parseClientMessage(rawData) {
  let text;
  if (typeof rawData === 'string') {
    text = rawData;
  } else if (Buffer.isBuffer(rawData)) {
    text = rawData.toString('utf8');
  } else {
    return { ok: false, code: 'INVALID_FRAME', message: 'Unsupported message format.' };
  }

  if (Buffer.byteLength(text, 'utf8') > MAX_INBOUND_MESSAGE_BYTES) {
    return { ok: false, code: 'MESSAGE_TOO_LARGE', message: 'Inbound message exceeds size limit.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_JSON', message: 'Inbound message must be valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'INVALID_MESSAGE', message: 'Inbound message must be a JSON object.' };
  }

  if (parsed.type === 'ping') {
    return { ok: true, type: 'ping' };
  }

  return {
    ok: false,
    code: 'UNSUPPORTED_MESSAGE_TYPE',
    message: 'Match state is read-only over WebSocket.',
  };
}
