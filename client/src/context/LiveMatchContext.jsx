import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MATCH_ID,
  fetchMatchSnapshot,
  fetchRecentMatchBalls,
} from '../services/matchService.js';
import { buildMatchWebSocketUrl } from '../services/websocket.js';
import {
  applyBallEventToState,
  mergeBallsBounded,
} from '../utils/matchEventReducer.js';
import { LiveMatchContext } from './liveMatchContextObject.js';

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

/**
 * Computes capped exponential backoff with +/- 20% jitter:
 * 1s -> 2s -> 4s -> 8s -> 15s (max).
 */
function getReconnectDelayMs(attempt) {
  const exp = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(attempt, 4));
  const jitter = exp * 0.2 * (Math.random() * 2 - 1);
  return Math.max(500, Math.round(exp + jitter));
}

/**
 * Single shared WebSocket + race-free hydration provider for the entire app.
 * Both Match Centre (`/`) and Scorecard (`/scorecard`) share this exact socket
 * — navigating between routes never opens redundant WebSocket connections.
 *
 * Connection states:
 *   'connecting' | 'catching_up' | 'live' | 'reconnecting' | 'offline' | 'unavailable'
 */
export function LiveMatchProvider({
  matchId = DEFAULT_MATCH_ID,
  children,
}) {
  const [matchState, setMatchState] = useState({
    match: null,
    balls: [],
    lastAppliedSeq: 0,
  });
  const [connectionState, setConnectionState] = useState('connecting');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [predictionWindow, setPredictionWindow] = useState(null);
  const [lastSettlement, setLastSettlement] = useState(null);
  const [liveLeaderboard, setLiveLeaderboard] = useState(null);
  const [latestInningsSummary, setLatestInningsSummary] = useState(null);
  const [syncVersion, setSyncVersion] = useState(0);

  const stateRef = useRef(matchState);
  const socketRef = useRef(null);
  const socketInstanceIdRef = useRef(0);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptRef = useRef(0);
  const mountedRef = useRef(true);
  const hydratingRef = useRef(false);
  const abortRef = useRef(null);
  const refreshInFlightRef = useRef(false);
  const chatSubscribersRef = useRef(new Set());
  const pendingCommentaryRef = useRef(new Map());

  const subscribeChat = useCallback((listener) => {
    chatSubscribersRef.current.add(listener);
    return () => {
      chatSubscribersRef.current.delete(listener);
    };
  }, []);

  const updateMatchState = useCallback((next) => {
    stateRef.current = next;
    setMatchState(next);
  }, []);

  const applyCommentaryUpdate = useCallback((payload) => {
    if (!payload || typeof payload.seq !== 'number' || typeof payload.commentary !== 'string') {
      return;
    }
    const current = stateRef.current;
    if (!current.match || current.balls.length === 0) {
      pendingCommentaryRef.current.set(payload.seq, payload);
      return;
    }
    let changed = false;
    const nextBalls = current.balls.map((b) => {
      if (b.seq !== payload.seq) return b;
      if (b.commentary === payload.commentary && b.commentarySource === 'ai') return b;
      changed = true;
      return {
        ...b,
        commentary: payload.commentary,
        aiCommentary: payload.commentary,
        commentarySource: payload.commentarySource || 'ai',
        commentaryStatus: payload.commentaryStatus || 'completed',
        commentaryGeneratedAt: payload.commentaryGeneratedAt || b.commentaryGeneratedAt,
      };
    });
    if (changed) {
      updateMatchState({
        ...current,
        balls: nextBalls,
      });
    } else {
      pendingCommentaryRef.current.set(payload.seq, payload);
    }
  }, [updateMatchState]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeCurrentSocket = useCallback(() => {
    socketInstanceIdRef.current += 1; // Invalidate stale callbacks immediately
    if (socketRef.current) {
      const ws = socketRef.current;
      socketRef.current = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === 0 || ws.readyState === 1) {
          ws.close(1000, 'Client cleanup');
        }
      } catch {
        // Ignore close errors
      }
    }
  }, []);

  const refreshAuthoritativeSnapshot = useCallback(async () => {
    if (!mountedRef.current || refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      const snapRes = await fetchMatchSnapshot(matchId);
      if (!mountedRef.current || !snapRes?.match) return;
      const current = stateRef.current;
      if (snapRes.match.lastSeq >= current.lastAppliedSeq) {
        updateMatchState({
          match: snapRes.match,
          balls: current.balls,
          lastAppliedSeq: Math.max(current.lastAppliedSeq, snapRes.match.lastSeq),
        });
      }
    } catch {
      // Non-fatal: keep current state; next WS event or reconnect recovers
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [matchId, updateMatchState]);

  const scheduleReconnectRef = useRef(null);

  const connectSocket = useCallback(
    (sinceSeq) => {
      if (!mountedRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionState('offline');
        return;
      }

      clearReconnectTimer();
      closeCurrentSocket();

      const instanceId = socketInstanceIdRef.current + 1;
      socketInstanceIdRef.current = instanceId;

      const wsUrl = buildMatchWebSocketUrl(matchId, sinceSeq);
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setConnectionState('reconnecting');
        scheduleReconnectRef.current?.();
        return;
      }

      socketRef.current = ws;
      setConnectionState(
        stateRef.current.match ? 'reconnecting' : 'connecting'
      );

      ws.onopen = () => {
        if (!mountedRef.current || socketInstanceIdRef.current !== instanceId) return;
        setConnectionState('catching_up');
        setError('');
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current || socketInstanceIdRef.current !== instanceId) return;

        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return; // Ignore malformed payload safely
        }

        if (!payload || typeof payload !== 'object') return;

        if (payload.type === 'replay_complete') {
          reconnectAttemptRef.current = 0;
          setConnectionState('live');
          setError('');
          // Signal prediction/leaderboard consumers to re-sync authoritative state
          // because non-ball events emitted during downtime are not ball-replayed.
          setSyncVersion((v) => v + 1);
          return;
        }

        if (payload.type === 'prediction_window' && payload.window) {
          setPredictionWindow(payload.window);
          return;
        }

        if (payload.type === 'prediction_settled') {
          setLastSettlement(payload);
          return;
        }

        if (payload.type === 'leaderboard' && Array.isArray(payload.leaderboard)) {
          setLiveLeaderboard(payload);
          return;
        }

        if (payload.type === 'chat' && payload.message) {
          for (const listener of chatSubscribersRef.current) {
            listener(payload.message);
          }
          return;
        }

        if (payload.type === 'commentary' && payload.matchId === matchId) {
          applyCommentaryUpdate(payload);
          return;
        }

        if (payload.type === 'innings_summary' && payload.summary) {
          setLatestInningsSummary(payload.summary);
          return;
        }

        if (payload.type === 'error') {
          if (payload.code === 'CURSOR_AHEAD' || payload.code === 'REPLAY_GAP') {
            // Re-hydrate cleanly from authoritative server snapshot
            hydrateAndConnectRef.current?.();
          } else {
            setError(payload.message || 'Realtime stream error.');
          }
          return;
        }

        if (payload.type === 'ball') {
          const result = applyBallEventToState(stateRef.current, payload);
          if (result.action === 'apply') {
            updateMatchState(result.state);
            if (result.needsSnapshotRefresh) {
              refreshAuthoritativeSnapshot();
            }
          } else if (result.action === 'gap') {
            // Sequence gap detected — reconnect from last successfully applied seq
            setConnectionState('catching_up');
            connectSocket(stateRef.current.lastAppliedSeq);
          }
        }
      };

      ws.onerror = () => {
        // Error is followed by onclose, which drives bounded reconnect
      };

      ws.onclose = () => {
        if (!mountedRef.current || socketInstanceIdRef.current !== instanceId) return;
        socketRef.current = null;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setConnectionState('offline');
          return;
        }
        setConnectionState('reconnecting');
        scheduleReconnectRef.current?.();
      };
    },
    [matchId, clearReconnectTimer, closeCurrentSocket, updateMatchState, refreshAuthoritativeSnapshot, applyCommentaryUpdate]
  );

  const hydrateAndConnectRef = useRef(null);

  const hydrateAndConnect = useCallback(async () => {
    if (!mountedRef.current || hydratingRef.current) return;
    hydratingRef.current = true;
    clearReconnectTimer();
    closeCurrentSocket();

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    if (!stateRef.current.match) {
      setIsLoading(true);
      setConnectionState('connecting');
    } else {
      setConnectionState('reconnecting');
    }

    try {
      // 1. Authoritative snapshot at committed sequence S
      const snapRes = await fetchMatchSnapshot(matchId, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;

      const snapshot = snapRes?.match;
      if (!snapshot) {
        throw new Error('Match snapshot response was empty.');
      }

      const snapshotSeq = snapshot.lastSeq || 0;

      // 2. Bounded recent history strictly capped at seq <= snapshotSeq so the
      // live cursor NEVER jumps ahead of the hydrated snapshot state!
      const recentRes = await fetchRecentMatchBalls(matchId, 30, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;

      const cappedBalls = (recentRes?.balls || [])
        .filter((b) => b.seq <= snapshotSeq)
        .map((b) => {
          const pending = pendingCommentaryRef.current.get(b.seq);
          if (!pending) return b;
          pendingCommentaryRef.current.delete(b.seq);
          return {
            ...b,
            commentary: pending.commentary,
            aiCommentary: pending.commentary,
            commentarySource: pending.commentarySource || 'ai',
            commentaryStatus: pending.commentaryStatus || 'completed',
          };
        });

      updateMatchState({
        match: snapshot,
        balls: mergeBallsBounded([], cappedBalls),
        lastAppliedSeq: snapshotSeq,
      });
      setError('');
      setIsLoading(false);

      // 3. Open native WebSocket with since=S so every subsequent ball arrives
      // in strict ascending order without gaps or duplicates.
      connectSocket(snapshotSeq);
    } catch (err) {
      if (!mountedRef.current || err.name === 'AbortError') return;
      setIsLoading(false);
      setError(err.message || 'Unable to connect to Krikbuzz Live server.');
      setConnectionState(stateRef.current.match ? 'reconnecting' : 'unavailable');
      scheduleReconnectRef.current?.();
    } finally {
      if (abortRef.current === controller) {
        hydratingRef.current = false;
        abortRef.current = null;
      }
    }
  }, [matchId, clearReconnectTimer, closeCurrentSocket, updateMatchState, connectSocket]);

  useEffect(() => {
    hydrateAndConnectRef.current = hydrateAndConnect;
    scheduleReconnectRef.current = () => {
      if (!mountedRef.current) return;
      clearReconnectTimer();
      const delay = getReconnectDelayMs(reconnectAttemptRef.current);
      reconnectAttemptRef.current += 1;

      reconnectTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        if (stateRef.current.match) {
          connectSocket(stateRef.current.lastAppliedSeq);
        } else {
          hydrateAndConnect();
        }
      }, delay);
    };
  }, [hydrateAndConnect, connectSocket, clearReconnectTimer]);

  useEffect(() => {
    mountedRef.current = true;
    hydrateAndConnect();

    const handleOffline = () => {
      clearReconnectTimer();
      closeCurrentSocket();
      setConnectionState('offline');
    };

    const handleOnline = () => {
      reconnectAttemptRef.current = 0;
      if (stateRef.current.match) {
        connectSocket(stateRef.current.lastAppliedSeq);
      } else {
        hydrateAndConnect();
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      mountedRef.current = false;
      hydratingRef.current = false;
      clearReconnectTimer();
      closeCurrentSocket();
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [hydrateAndConnect, connectSocket, clearReconnectTimer, closeCurrentSocket]);

  const retry = useCallback(() => {
    reconnectAttemptRef.current = 0;
    if (stateRef.current.match) {
      connectSocket(stateRef.current.lastAppliedSeq);
    } else {
      hydrateAndConnect();
    }
  }, [connectSocket, hydrateAndConnect]);

  const value = useMemo(
    () => ({
      match: matchState.match,
      balls: matchState.balls,
      lastAppliedSeq: matchState.lastAppliedSeq,
      connectionState,
      isLoading,
      error,
      isStale:
        connectionState === 'reconnecting' ||
        connectionState === 'offline' ||
        connectionState === 'unavailable',
      predictionWindow,
      lastSettlement,
      liveLeaderboard,
      latestInningsSummary,
      subscribeChat,
      syncVersion,
      retry,
    }),
    [
      matchState,
      connectionState,
      isLoading,
      error,
      predictionWindow,
      lastSettlement,
      liveLeaderboard,
      latestInningsSummary,
      subscribeChat,
      syncVersion,
      retry,
    ]
  );

  return (
    <LiveMatchContext.Provider value={value}>
      {children}
    </LiveMatchContext.Provider>
  );
}
