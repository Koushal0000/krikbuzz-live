import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useFanChat } from '../hooks/useFanChat.js';
import { useLiveMatch } from '../hooks/useLiveMatch.js';
import { MAX_CHAT_LENGTH } from '../services/chatService.js';

function getInitials(name = '') {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'CF'
  );
}

function formatTimestamp(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

const CONNECTION_BADGE = {
  connecting: { label: 'Connecting…', dot: 'bg-[#8AA0BD]' },
  catching_up: { label: 'Catching up…', dot: 'bg-[#3878F2]' },
  live: { label: 'Live', dot: 'bg-[#FF795C]' },
  reconnecting: { label: 'Reconnecting…', dot: 'bg-[#D63B47]' },
  offline: { label: 'Offline', dot: 'bg-[#D63B47]' },
  unavailable: { label: 'Unavailable', dot: 'bg-[#D63B47]' },
};

export function FanZonePage() {
  useDocumentTitle('Fan Zone');
  const { user, isAuthenticated } = useAuth();
  const { match, connectionState } = useLiveMatch();
  const {
    messages,
    hasOlder,
    syncState,
    isLoadingOlder,
    isSending,
    error,
    successNote,
    clearFeedback,
    loadOlder,
    sendMessage,
  } = useFanChat('demo', { pageSize: 50 });

  const [draft, setDraft] = useState('');
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const feedRef = useRef(null);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const loadingOlderScrollRef = useRef(null);

  const badge = CONNECTION_BADGE[connectionState] || CONNECTION_BADGE.connecting;

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distanceFromBottom < 80;
    if (nearBottomRef.current) setHasNewBelow(false);
  };

  const scrollToLatest = () => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setHasNewBelow(false);
  };

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;

    // Preserve scroll position after prepending older messages
    if (loadingOlderScrollRef.current !== null) {
      const prevScrollHeight = loadingOlderScrollRef.current;
      el.scrollTop += el.scrollHeight - prevScrollHeight;
      loadingOlderScrollRef.current = null;
      prevCountRef.current = messages.length;
      return;
    }

    if (messages.length > prevCountRef.current) {
      if (nearBottomRef.current || prevCountRef.current === 0) {
        scrollToLatest();
      } else {
        setHasNewBelow(true);
      }
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  const handleLoadOlder = async () => {
    if (feedRef.current) {
      loadingOlderScrollRef.current = feedRef.current.scrollHeight;
    }
    await loadOlder();
  };

  const trimmedLength = draft.trim().length;
  const charCount = draft.length;
  const isOverLimit = charCount > MAX_CHAT_LENGTH;
  const canSend = isAuthenticated && trimmedLength > 0 && !isOverLimit && !isSending;

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (!canSend) return;
    const textToSend = draft;
    const res = await sendMessage(textToSend);
    // Only clear draft on confirmed approval & persistence (preserve on 422/429/503!)
    if (res.ok) {
      setDraft('');
      nearBottomRef.current = true;
      setTimeout(scrollToLatest, 20);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] bg-[#F0F4FA]">
      {/* Dark Broadcast Sub-Header */}
      <div className="bg-[#101C30] text-white">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C6D5EB] hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Match Centre</span>
          </Link>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FF795C]">
                Community
              </p>
              <h1 className="mt-0.5 font-display text-2xl font-extrabold tracking-[-0.025em] sm:text-3xl">
                Fan Zone
              </h1>
              <p className="mt-1 text-xs text-[#B8C7DD] sm:text-sm">
                {match
                  ? `${match.battingTeam?.name} ${match.totalRuns}/${match.wickets} (${match.overs} ov) · ${match.tournament}`
                  : 'Live match discussion with automated AI safety screening.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold text-white"
              >
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${badge.dot}`} />
                <span>{badge.label}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#3878F2]/40 bg-[#3878F2]/15 px-3 py-1 text-[11px] font-semibold text-[#DCE8FC]">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                <span>AI moderated</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Chat Container */}
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col overflow-hidden rounded-2xl border border-[#DCE4EF] bg-white shadow-[0_1px_3px_rgba(16,28,48,0.04)]">
          {syncState === 'sync_error' && (
            <div
              role="alert"
              className="flex items-center gap-2 border-b border-[#D63B47]/25 bg-[#FDF1F2] px-4 py-2 text-xs font-medium text-[#A32732]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Chat history could not be fully synchronized. Refresh or reconnect to retry.</span>
            </div>
          )}

          {/* Chronological Message Feed */}
          <div className="relative">
            <div
              ref={feedRef}
              onScroll={handleScroll}
              role="log"
              aria-live="polite"
              aria-label="Fan chat messages"
              className="h-[52vh] min-h-[340px] max-h-[560px] overflow-y-auto px-4 py-4 sm:px-6"
            >
              {hasOlder && (
                <div className="mb-4 text-center">
                  <button
                    type="button"
                    disabled={isLoadingOlder}
                    onClick={handleLoadOlder}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE4EF] bg-[#F5F9FF] px-3.5 py-1.5 text-xs font-bold text-[#203B60] hover:bg-[#DCE8FC] disabled:opacity-60 cursor-pointer transition-colors"
                  >
                    {isLoadingOlder ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Loading older…</span>
                      </>
                    ) : (
                      <span>Load older messages</span>
                    )}
                  </button>
                </div>
              )}

              {syncState === 'loading' ? (
                <div className="space-y-3" aria-busy="true">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-12 animate-pulse rounded-xl bg-[#F0F4FA]" />
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <MessageSquare className="h-9 w-9 text-[#B6C5DC]" aria-hidden="true" />
                  <p className="mt-3 font-display text-base font-bold text-[#142238]">
                    Quiet in the stands so far
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-[#52647D]">
                    Share your take on the match — respectful cricket banter in English, Hindi, or Telugu is welcome.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3.5">
                  {messages.map((item) => {
                    const isOwn = user?.id === item.sender?.id;
                    return (
                      <li
                        key={item.id}
                        className={`flex items-start gap-3 ${isOwn ? 'flex-row-reverse' : ''}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold ${
                            isOwn
                              ? 'bg-[#2463DC] text-white'
                              : 'bg-[#DCE8FC] text-[#142943]'
                          }`}
                        >
                          {getInitials(item.sender?.name)}
                        </span>

                        <div
                          className={`min-w-0 max-w-[82%] rounded-2xl px-3.5 py-2.5 sm:max-w-[70%] ${
                            isOwn
                              ? 'rounded-tr-sm bg-[#2463DC] text-white'
                              : 'rounded-tl-sm bg-[#F0F4FA] text-[#142238]'
                          }`}
                        >
                          <div
                            className={`flex items-baseline gap-2 ${
                              isOwn ? 'justify-end text-white/80' : 'text-[#52647D]'
                            }`}
                          >
                            <span
                              className={`truncate text-[11.5px] font-bold ${
                                isOwn ? 'text-white' : 'text-[#142238]'
                              }`}
                            >
                              {isOwn ? 'You' : item.sender?.name}
                            </span>
                            <span className="shrink-0 text-[10px] font-medium tabular-nums">
                              {formatTimestamp(item.createdAt)}
                            </span>
                          </div>
                          {/* Plain text only — prevents XSS & HTML injection */}
                          <p className="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">
                            {item.text}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {hasNewBelow && (
              <button
                type="button"
                onClick={scrollToLatest}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 rounded-full bg-[#101C30] px-3.5 py-1.5 text-xs font-bold text-white shadow-md hover:bg-[#203B60] cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New messages</span>
              </button>
            )}
          </div>

          {/* Feedback Banners */}
          {error && (
            <div
              role="alert"
              className={`flex items-start gap-2 border-t px-4 py-2.5 text-xs font-medium sm:px-6 ${
                error.status === 422
                  ? 'border-[#FF795C]/40 bg-[#FFF4F1] text-[#8E321D]'
                  : 'border-[#D63B47]/30 bg-[#FDF1F2] text-[#A32732]'
              }`}
            >
              {error.status === 422 ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#C9462B]" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{error.message}</span>
            </div>
          )}

          {successNote && !error && (
            <div
              role="status"
              className="sr-only"
            >
              {successNote}
            </div>
          )}

          {/* Composer */}
          <div className="border-t border-[#DCE4EF] bg-[#F8FAFE] p-3.5 sm:px-6 sm:py-4">
            {!isAuthenticated ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-[#3B516E] sm:text-sm">
                  Sign in to join the live match conversation.
                </p>
                <Link
                  to="/login"
                  className="inline-flex shrink-0 rounded-full bg-[#2463DC] px-5 py-2 text-xs font-bold text-white hover:bg-[#1A4EC0] transition-colors"
                >
                  Sign in
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-2">
                <div className="flex items-end gap-2.5">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="fan-chat-input" className="sr-only">
                      Write a message for Fan Zone
                    </label>
                    <textarea
                      id="fan-chat-input"
                      rows={2}
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        if (error) clearFeedback();
                      }}
                      onKeyDown={handleKeyDown}
                      placeholder="React to the latest delivery… (Enter to send, Shift+Enter for new line)"
                      aria-invalid={isOverLimit}
                      className={`w-full resize-none rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#142238] placeholder:text-[#7A8BA3] focus:outline-none focus:ring-2 ${
                        isOverLimit
                          ? 'border-[#D63B47] focus:ring-[#D63B47]/40'
                          : 'border-[#DCE4EF] focus:border-[#2463DC] focus:ring-[#2463DC]/30'
                      }`}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send chat message"
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#2463DC] px-4 text-sm font-bold text-white transition-colors hover:bg-[#1A4EC0] disabled:cursor-not-allowed disabled:bg-[#9BB7EC] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101C30] focus-visible:ring-offset-2"
                  >
                    {isSending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52647D]">
                  <span>
                    Max 5 messages per 10s · Messages are screened by AI moderation before appearing.
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      isOverLimit ? 'text-[#B82D39]' : 'text-[#52647D]'
                    }`}
                  >
                    {charCount} / {MAX_CHAT_LENGTH}
                  </span>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
