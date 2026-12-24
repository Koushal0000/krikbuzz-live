import { apiRequest } from './api.js';

export const DEFAULT_MATCH_ID = 'demo';

export function fetchPredictionWindow(matchId = DEFAULT_MATCH_ID, signal) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions/window`, {
    method: 'GET',
    signal,
  });
}

export function fetchMyPredictionState(matchId = DEFAULT_MATCH_ID, token, signal) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    method: 'GET',
    token,
    signal,
  });
}

export function submitPrediction({
  matchId = DEFAULT_MATCH_ID,
  innings,
  over,
  bucket,
  cycleId,
  token,
}) {
  const payload = { innings, over, bucket };
  if (cycleId) payload.cycleId = cycleId;
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    token,
    body: payload,
  });
}

export function fetchLeaderboard(
  matchId = DEFAULT_MATCH_ID,
  { scope = 'all', limit = 50 } = {},
  signal
) {
  const params = new URLSearchParams({
    scope,
    limit: String(limit),
  });
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard?${params.toString()}`,
    {
      method: 'GET',
      signal,
    }
  );
}
