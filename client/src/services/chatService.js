import { apiRequest } from './api.js';

export const DEFAULT_MATCH_ID = 'demo';
export const MAX_CHAT_LENGTH = 300;

export function fetchChatHistory(
  { matchId = DEFAULT_MATCH_ID, limit = 50, before, after } = {},
  signal
) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set('before', before);
  if (after) params.set('after', after);
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    {
      method: 'GET',
      signal,
    }
  );
}

export function sendChatMessage({ matchId = DEFAULT_MATCH_ID, text, token }) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    token,
    body: { text },
  });
}
