import { API_BASE_URL } from './api.js';

/**
 * Resolves the WebSocket base URL from `VITE_WS_BASE_URL` or derives `ws:`/`wss:`
 * cleanly from `VITE_API_BASE_URL` so production never hardcodes localhost.
 */
export function resolveWebSocketBaseUrl() {
  const configured = import.meta.env.VITE_WS_BASE_URL;
  if (configured && typeof configured === 'string') {
    return configured.replace(/\/+$/, '');
  }

  try {
    const apiUrl = new URL(API_BASE_URL);
    apiUrl.protocol = apiUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${apiUrl.protocol}//${apiUrl.host}`;
  } catch {
    return 'ws://localhost:5000';
  }
}

/**
 * Builds the required native WebSocket subscription URL:
 *   /ws?matchId=<id>&since=<seq>
 */
export function buildMatchWebSocketUrl(matchId = 'demo', since = 0) {
  const base = resolveWebSocketBaseUrl();
  const safeSince = Number.isSafeInteger(since) && since >= 0 ? since : 0;
  return `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${safeSince}`;
}
