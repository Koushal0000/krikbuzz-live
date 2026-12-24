import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MATCH_ID,
  fetchChatHistory,
  sendChatMessage,
} from '../services/chatService.js';
import { useAuth } from './useAuth.js';
import { useLiveMatch } from './useLiveMatch.js';

const MAX_RENDERED_CHAT = 150;

function mergeUniqueMessages(existing = [], incoming = [], { capTail = true } = {}) {
  const byId = new Map();
  for (const m of existing) {
    if (m?.id) byId.set(m.id, m);
  }
  for (const m of incoming) {
    if (m?.id) byId.set(m.id, m);
  }
  const sorted = Array.from(byId.values()).sort((a, b) => {
    const tDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (tDiff !== 0) return tDiff;
    return String(a.id).localeCompare(String(b.id));
  });
  return capTail && sorted.length > MAX_RENDERED_CHAT
    ? sorted.slice(-MAX_RENDERED_CHAT)
    : sorted;
}

/**
 * Shared real-time Fan Chat hook backed by MongoDB cursor pagination and
 * the existing native WebSocket connection (`subscribeChat`).
 *
 * Guarantees:
 *   - Deduplicates by stable message ID (HTTP 201 + WS echo never render twice).
 *   - Recovers missed messages on WS reconnect via `after=newestCursor`.
 *   - Preserves independent chat cursor without touching `Ball.seq`.
 *   - Never optimistically shows unmoderated content as publicly approved.
 */
export function useFanChat(matchId = DEFAULT_MATCH_ID, { pageSize = 50 } = {}) {
  const { token, isAuthenticated } = useAuth();
  const { subscribeChat, syncVersion } = useLiveMatch();

  const [messages, setMessages] = useState([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [oldestCursor, setOldestCursor] = useState(null);
  const [newestCursor, setNewestCursor] = useState(null);
  const [syncState, setSyncState] = useState('loading'); // loading | synced | sync_error
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState(null); // { code, status, message }
  const [successNote, setSuccessNote] = useState('');

  const newestCursorRef = useRef(null);
  const hydratedRef = useRef(false);
  const pendingLiveRef = useRef([]);
  const sendLockRef = useRef(false);
  const abortRef = useRef(null);
  const lastSyncVersionRef = useRef(syncVersion);

  const appendLiveMessage = useCallback((msg) => {
    if (!msg || msg.matchId !== matchId) return;
    if (!hydratedRef.current) {
      pendingLiveRef.current.push(msg);
      return;
    }
    setMessages((prev) => mergeUniqueMessages(prev, [msg]));
    if (msg.cursor) {
      newestCursorRef.current = msg.cursor;
      setNewestCursor(msg.cursor);
    }
  }, [matchId]);

  // Initial hydration + live WS subscription (never loses messages committed mid-load)
  useEffect(() => {
    const unsubscribe = subscribeChat(appendLiveMessage);

    const controller = new AbortController();
    abortRef.current = controller;
    hydratedRef.current = false;
    pendingLiveRef.current = [];
    setSyncState('loading');

    (async () => {
      try {
        const res = await fetchChatHistory(
          { matchId, limit: pageSize },
          controller.signal
        );
        if (controller.signal.aborted) return;

        const merged = mergeUniqueMessages(
          Array.isArray(res?.messages) ? res.messages : [],
          pendingLiveRef.current
        );
        pendingLiveRef.current = [];
        hydratedRef.current = true;

        setMessages(merged);
        setHasOlder(Boolean(res?.hasOlder));
        setOldestCursor(res?.oldestCursor ?? (merged[0]?.cursor || null));
        const latest = merged.length > 0 ? merged[merged.length - 1].cursor : res?.newestCursor ?? null;
        newestCursorRef.current = latest;
        setNewestCursor(latest);
        setSyncState('synced');
      } catch (err) {
        if (err.name === 'AbortError') return;
        hydratedRef.current = true;
        setSyncState('sync_error');
      }
    })();

    return () => {
      unsubscribe();
      controller.abort();
    };
  }, [matchId, pageSize, subscribeChat, appendLiveMessage]);

  // Reconnect recovery: pull missed messages since `newestCursor` after WS `replay_complete`
  useEffect(() => {
    if (syncVersion === lastSyncVersionRef.current) return;
    lastSyncVersionRef.current = syncVersion;

    if (!hydratedRef.current || !newestCursorRef.current) return;

    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetchChatHistory(
          { matchId, limit: 100, after: newestCursorRef.current },
          controller.signal
        );
        if (controller.signal.aborted) return;
        if (Array.isArray(res?.messages) && res.messages.length > 0) {
          setMessages((prev) => mergeUniqueMessages(prev, res.messages));
          const last = res.messages[res.messages.length - 1];
          if (last?.cursor) {
            newestCursorRef.current = last.cursor;
            setNewestCursor(last.cursor);
          }
        }
        setSyncState('synced');
      } catch (err) {
        if (err.name === 'AbortError') return;
        setSyncState('sync_error');
      }
    })();

    return () => controller.abort();
  }, [syncVersion, matchId]);

  const loadOlder = useCallback(async () => {
    if (isLoadingOlder || !hasOlder || !oldestCursor) return;
    setIsLoadingOlder(true);
    try {
      const res = await fetchChatHistory({
        matchId,
        limit: pageSize,
        before: oldestCursor,
      });
      const olderBatch = Array.isArray(res?.messages) ? res.messages : [];
      setMessages((prev) => mergeUniqueMessages(olderBatch, prev, { capTail: false }));
      setHasOlder(Boolean(res?.hasOlder));
      setOldestCursor(res?.oldestCursor ?? (olderBatch[0]?.cursor || oldestCursor));
    } catch {
      // Keep existing feed visible; allow retry
    } finally {
      setIsLoadingOlder(false);
    }
  }, [isLoadingOlder, hasOlder, oldestCursor, matchId, pageSize]);

  const sendMessage = useCallback(
    async (rawText) => {
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      if (!isAuthenticated || !token) {
        setError({
          code: 'UNAUTHORIZED',
          status: 401,
          message: 'Please sign in to post in Fan Zone.',
        });
        return { ok: false };
      }
      if (!text) {
        setError({
          code: 'EMPTY',
          status: 400,
          message: 'Enter a message before sending.',
        });
        return { ok: false };
      }
      if (sendLockRef.current) return { ok: false };

      sendLockRef.current = true;
      setIsSending(true);
      setError(null);
      setSuccessNote('');

      try {
        const res = await sendChatMessage({ matchId, text, token });
        if (res?.message) {
          setMessages((prev) => mergeUniqueMessages(prev, [res.message]));
          if (res.message.cursor) {
            newestCursorRef.current = res.message.cursor;
            setNewestCursor(res.message.cursor);
          }
        }
        setSuccessNote('Message posted.');
        return { ok: true, message: res?.message };
      } catch (err) {
        const code = err?.code || 'SEND_FAILED';
        const status = err?.status || 500;
        let friendlyMessage = err?.message || 'Unable to send message right now.';
        if (code === 'CHAT_RATE_LIMITED' || status === 429) {
          friendlyMessage = err?.message || 'Too many messages — max 5 per 10 seconds.';
        } else if (code === 'MODERATION_REJECTED' || status === 422) {
          friendlyMessage =
            err?.message || 'Your message was blocked by moderation for unsafe content.';
        } else if (status === 503) {
          friendlyMessage =
            err?.message || 'Moderation service is temporarily unavailable. Please retry shortly.';
        }
        setError({ code, status, message: friendlyMessage });
        return { ok: false, error: { code, status, message: friendlyMessage } };
      } finally {
        sendLockRef.current = false;
        setIsSending(false);
      }
    },
    [isAuthenticated, token, matchId]
  );

  return {
    messages,
    hasOlder,
    oldestCursor,
    newestCursor,
    syncState,
    isLoadingOlder,
    isSending,
    error,
    successNote,
    clearFeedback: () => {
      setError(null);
      setSuccessNote('');
    },
    loadOlder,
    sendMessage,
  };
}
