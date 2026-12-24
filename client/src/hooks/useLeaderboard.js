import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MATCH_ID,
  fetchLeaderboard,
} from '../services/predictionService.js';
import { useLiveMatch } from './useLiveMatch.js';

/**
 * Real-time leaderboard hook backed by MongoDB aggregation and native WS updates.
 * Re-syncs automatically on mount, scope changes, settlements, and WS reconnects.
 */
export function useLeaderboard(matchId = DEFAULT_MATCH_ID, { scope = 'all', limit = 50 } = {}) {
  const { liveLeaderboard, lastSettlement, syncVersion } = useLiveMatch();

  const [data, setData] = useState({
    matchId,
    scope,
    cycleId: null,
    activeCycleId: null,
    totalParticipants: 0,
    leaderboard: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const abortRef = useRef(null);
  const updateSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const mySeq = ++updateSeqRef.current;

    try {
      const res = await fetchLeaderboard(matchId, { scope, limit }, controller.signal);
      if (controller.signal.aborted || mySeq !== updateSeqRef.current) return;
      setData({
        matchId: res?.matchId || matchId,
        scope: res?.scope || scope,
        cycleId: res?.cycleId ?? null,
        activeCycleId: res?.activeCycleId ?? null,
        totalParticipants: Number(res?.totalParticipants) || 0,
        leaderboard: Array.isArray(res?.leaderboard) ? res.leaderboard : [],
      });
      setError('');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Unable to load leaderboard.');
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  }, [matchId, scope, limit]);

  useEffect(() => {
    load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load, syncVersion]);

  // Apply real-time WS leaderboard broadcast directly for cumulative view
  // whenever the broadcast already covers the requested limit or all participants
  useEffect(() => {
    if (!liveLeaderboard || liveLeaderboard.matchId !== matchId) return;
    const total = Number(liveLeaderboard.totalParticipants ?? liveLeaderboard.leaderboard.length);
    const hasCompleteSet = total <= liveLeaderboard.leaderboard.length;
    if (scope === 'all' && (limit <= 20 || hasCompleteSet)) {
      updateSeqRef.current += 1; // Invalidate any older in-flight REST response
      abortRef.current?.abort();
      setData({
        matchId: liveLeaderboard.matchId,
        scope: 'all',
        cycleId: null,
        activeCycleId: liveLeaderboard.activeCycleId || null,
        totalParticipants: total,
        leaderboard: liveLeaderboard.leaderboard.slice(0, limit),
      });
      setIsLoading(false);
      setError('');
    } else {
      load();
    }
  }, [liveLeaderboard, matchId, scope, limit, load]);

  // Re-fetch when settlement completes in case scope === 'cycle' or > 20 rows
  useEffect(() => {
    if (!lastSettlement || lastSettlement.matchId !== matchId) return;
    if (scope === 'cycle') {
      load();
    }
  }, [lastSettlement, matchId, scope, load]);

  return {
    ...data,
    isLoading,
    error,
    refresh: load,
  };
}
