import { apiRequest } from './api.js';

export const DEFAULT_MATCH_ID = 'demo';

export function askTheMatch({ matchId = DEFAULT_MATCH_ID, question, signal }) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: 'POST',
    body: { question },
    signal,
  });
}

export function fetchInningsSummaries(matchId = DEFAULT_MATCH_ID, signal) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/innings-summaries`, {
    method: 'GET',
    signal,
  });
}
