import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MATCH_ID,
  fetchMyPredictionState,
  fetchPredictionWindow,
  submitPrediction,
} from '../services/predictionService.js';
import { useAuth } from './useAuth.js';
import { useLiveMatch } from './useLiveMatch.js';

/**
 * Authoritative prediction hook shared by Match Centre (`PredictionCard`) and
 * the dedicated `/predictions` page.
 *
 * Syncs from REST on mount, after reconnect (`syncVersion`), and after every
 * `prediction_window` / `prediction_settled` WebSocket event.
 */
export function usePredictions(matchId = DEFAULT_MATCH_ID) {
  const { token, isAuthenticated } = useAuth();
  const { predictionWindow, lastSettlement, syncVersion, match } = useLiveMatch();

  const [windowState, setWindowState] = useState(null);
  const [currentPrediction, setCurrentPrediction] = useState(null);
  const [lockedPrediction, setLockedPrediction] = useState(null);
  const [stats, setStats] = useState({
    totalPoints: 0,
    totalSubmitted: 0,
    settledCount: 0,
    pendingCount: 0,
    voidCount: 0,
    exactPredictions: 0,
    adjacentPredictions: 0,
    accuracy: 0,
  });
  const [history, setHistory] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitMessage, setSubmitMessage] = useState('');

  const abortRef = useRef(null);
  const submitLockRef = useRef(false);

  const loadState = useCallback(async ({ preserveError = false } = {}) => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (isAuthenticated && token) {
        const data = await fetchMyPredictionState(matchId, token, controller.signal);
        if (controller.signal.aborted) return;
        setWindowState(data?.window ?? null);
        setCurrentPrediction(data?.currentPrediction ?? null);
        setLockedPrediction(data?.lockedPrediction ?? null);
        if (data?.stats) setStats(data.stats);
        setHistory(Array.isArray(data?.history) ? data.history : []);
        if (!preserveError) setError('');
      } else {
        const data = await fetchPredictionWindow(matchId, controller.signal);
        if (controller.signal.aborted) return;
        setWindowState(data?.window ?? null);
        setCurrentPrediction(null);
        setLockedPrediction(null);
        setHistory([]);
        if (!preserveError) setError('');
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      if (!preserveError) setError(err.message || 'Unable to load prediction state.');
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  }, [matchId, isAuthenticated, token]);

  // Initial load & refresh on auth change or WebSocket reconnect (`syncVersion`)
  useEffect(() => {
    loadState();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadState, syncVersion]);

  // Update window immediately on authoritative WS `prediction_window` events
  // and refresh personal state so `currentPrediction`/`lockedPrediction` match.
  useEffect(() => {
    if (!predictionWindow || predictionWindow.matchId !== matchId) return;
    setWindowState(predictionWindow);
    if (isAuthenticated && token) {
      loadState();
    }
  }, [predictionWindow, matchId, isAuthenticated, token, loadState]);

  // Refresh personal history/stats/points when any over settles or voids
  useEffect(() => {
    if (!lastSettlement || lastSettlement.matchId !== matchId) return;
    if (isAuthenticated && token) {
      loadState();
    }
  }, [lastSettlement, matchId, isAuthenticated, token, loadState]);

  // Refresh when cycleId changes so stale cycle picks are never displayed
  useEffect(() => {
    if (!match?.cycleId) return;
    if (windowState?.cycleId && windowState.cycleId !== match.cycleId) {
      loadState();
    }
  }, [match?.cycleId, windowState?.cycleId, loadState]);

  const placePrediction = useCallback(
    async (bucket) => {
      if (!isAuthenticated || !token) {
        setError('Please sign in to submit a prediction.');
        return { ok: false };
      }
      if (!windowState?.open || !windowState.eligibleOver || !windowState.eligibleInnings) {
        setError('Prediction window is currently closed.');
        return { ok: false };
      }
      if (submitLockRef.current) {
        return { ok: false };
      }

      submitLockRef.current = true;
      setIsSubmitting(true);
      setError('');
      setSubmitMessage('');

      try {
        const res = await submitPrediction({
          matchId,
          innings: windowState.eligibleInnings,
          over: windowState.eligibleOver,
          bucket,
          cycleId: windowState.cycleId,
          token,
        });
        setCurrentPrediction(res.prediction);
        setWindowState(res.window);
        setSubmitMessage(
          `Locked in ${res.prediction.bucket} runs for Over ${res.prediction.over}.`
        );
        // Re-sync history & stats cleanly from backend
        await loadState();
        return { ok: true, prediction: res.prediction };
      } catch (err) {
        setError(err.message || 'Could not submit prediction.');
        // Re-sync authoritative state (e.g. if over just locked on server!)
        // without wiping the inline rejection message the user just triggered.
        loadState({ preserveError: true });
        return { ok: false, error: err };
      } finally {
        submitLockRef.current = false;
        setIsSubmitting(false);
      }
    },
    [matchId, isAuthenticated, token, windowState, loadState]
  );

  return {
    window: windowState,
    currentPrediction,
    lockedPrediction,
    stats,
    history,
    isLoading,
    isSubmitting,
    error,
    submitMessage,
    clearMessages: () => {
      setError('');
      setSubmitMessage('');
    },
    placePrediction,
    refresh: loadState,
  };
}
