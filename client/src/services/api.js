import { getStoredToken } from '../utils/tokenStorage.js';

const DEFAULT_API_BASE_URL = 'http://localhost:5000';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL
).replace(/\/+$/, '');

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  constructor(message, status = 0, code = 'NETWORK_ERROR', details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Central HTTP request helper.
 * Automatically sends JSON headers and the Bearer token when available.
 */
export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    token,
    auth = true,
    signal,
  } = options;

  const headers = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const activeToken = token ?? (auth ? getStoredToken() : null);
  if (auth && activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'Unable to reach the Krikbuzz Live server. Please verify the API is running.',
      0,
      'NETWORK_ERROR'
    );
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const error = new ApiError(
      payload?.error || `Request failed (${response.status}).`,
      response.status,
      payload?.code || 'HTTP_ERROR',
      payload?.details
    );

    if (
      response.status === 401 &&
      auth &&
      activeToken &&
      typeof unauthorizedHandler === 'function'
    ) {
      unauthorizedHandler(error);
    }

    throw error;
  }

  return payload;
}
