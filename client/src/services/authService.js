import { apiRequest } from './api.js';

export function signupRequest({ name, email, password }) {
  // Confirm password is strictly client-side and never sent over the wire.
  return apiRequest('/api/auth/signup', {
    method: 'POST',
    auth: false,
    body: { name, email, password },
  });
}

export function loginRequest({ email, password }) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    auth: false,
    body: { email, password },
  });
}

export function fetchCurrentUser(token, signal) {
  return apiRequest('/api/auth/me', {
    method: 'GET',
    auth: true,
    token,
    signal,
  });
}
