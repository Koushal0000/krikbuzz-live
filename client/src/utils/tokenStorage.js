const TOKEN_KEY = 'krikbuzz_auth_token';

/**
 * Browser Bearer token storage helper.
 *
 * Security tradeoff (documented in ARCHITECTURE.md):
 * The competition requires standard `Authorization: Bearer <token>` requests
 * from clients, so an HttpOnly cookie-only flow cannot replace Bearer auth.
 * We store ONLY the signed JWT string (never passwords or user profiles) in
 * localStorage so sessions persist across reloads. This tradeoff carries XSS
 * risk if untrusted scripts ever execute; therefore we rely on React's default
 * escaping, strict server CORS, Helmet headers, short JWT expiration, and zero
 * `dangerouslySetInnerHTML` usage.
 */
export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    }
  } catch {
    // Ignore storage quota or restricted-context failures gracefully.
  }
}

export function clearStoredToken() {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore restricted-context failures gracefully.
  }
}
