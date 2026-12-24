import { useCallback, useEffect, useMemo, useState } from 'react';
import { setUnauthorizedHandler } from '../services/api.js';
import {
  fetchCurrentUser,
  loginRequest,
  signupRequest,
} from '../services/authService.js';
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from '../utils/tokenStorage.js';
import { AuthContext } from './authContextObject.js';

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(getStoredToken()));
  const [sessionNotice, setSessionNotice] = useState('');

  const clearSession = useCallback((notice = '') => {
    clearStoredToken();
    setToken(null);
    setUser(null);
    setSessionNotice(notice);
  }, []);

  // Automatically clear stale client auth state if any authenticated API call returns 401.
  useEffect(() => {
    setUnauthorizedHandler((err) => {
      const message =
        err?.code === 'TOKEN_EXPIRED'
          ? 'Your session has expired. Please sign in again.'
          : 'Your session is no longer valid. Please sign in again.';
      clearSession(message);
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession]);

  // Restore user session on initial mount when a Bearer token is present.
  useEffect(() => {
    const initialToken = getStoredToken();
    if (!initialToken) {
      setIsLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    fetchCurrentUser(initialToken, controller.signal)
      .then((data) => {
        if (!active) return;
        setUser(data.user);
        setToken(initialToken);
      })
      .catch((err) => {
        if (!active || err.name === 'AbortError') return;
        if (err.status === 401) {
          clearSession(
            err.code === 'TOKEN_EXPIRED'
              ? 'Your session has expired. Please sign in again.'
              : 'Your saved session could not be verified. Please sign in again.'
          );
        } else {
          // Network/server temporarily unavailable — clear active user without
          // destroying a potentially valid token unless it was explicitly rejected.
          setUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [clearSession]);

  const login = useCallback(async ({ email, password }) => {
    const data = await loginRequest({ email, password });
    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setSessionNotice('');
    return data.user;
  }, []);

  const signup = useCallback(async ({ name, email, password }) => {
    const data = await signupRequest({ name, email, password });
    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setSessionNotice('');
    return data.user;
  }, []);

  const logout = useCallback(() => {
    clearSession('');
  }, [clearSession]);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice('');
  }, []);

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(user && token),
      isLoading,
      sessionNotice,
      clearSessionNotice,
      login,
      signup,
      logout,
    }),
    [
      user,
      token,
      isLoading,
      sessionNotice,
      clearSessionNotice,
      login,
      signup,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
