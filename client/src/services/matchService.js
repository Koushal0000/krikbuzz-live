import { apiRequest } from './api.js';

export const DEFAULT_MATCH_ID = 'demo';

/**
 * Fetches the authoritative match snapshot with derived scoreboard statistics.
 */
export function fetchMatchSnapshot(matchId = DEFAULT_MATCH_ID, signal) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}`, {
    method: 'GET',
    auth: false,
    signal,
  });
}

/**
 * Bounded initial delivery feed fetch so the browser never loads the entire
 * multi-month ball history on first visit.
 */
export function fetchRecentMatchBalls(
  matchId = DEFAULT_MATCH_ID,
  limit = 30,
  signal
) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/balls/recent?limit=${limit}`,
    {
      method: 'GET',
      auth: false,
      signal,
    }
  );
}

/**
 * Mandatory incremental replay fetch used during temporary HTTP polling
 * (until Milestone 3 replaces polling with native WebSockets at `/ws`).
 */
export function fetchMatchBallsSince(
  matchId = DEFAULT_MATCH_ID,
  since = 0,
  signal
) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    {
      method: 'GET',
      auth: false,
      signal,
    }
  );
}
