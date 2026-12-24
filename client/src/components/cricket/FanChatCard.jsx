import { MessageSquare, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.js';
import { useFanChat } from '../../hooks/useFanChat.js';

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

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Compact live Fan Chat card on Match Centre sidebar.
 * Displays ONLY real approved messages from MongoDB + WS (zero fake users).
 */
export function FanChatCard({ matchId = 'demo' }) {
  const { user } = useAuth();
  const { messages, syncState } = useFanChat(matchId, { pageSize: 5 });
  const recent = messages.slice(-4);

  return (
    <section
      aria-labelledby="fanchat-heading"
      className="rounded-2xl border border-[#DCE4EF] bg-white p-5 text-[#142238]"
    >
      <div className="flex items-end justify-between gap-2 border-b border-[#DCE4EF] pb-3.5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2463DC]">
            Community
          </p>
          <h2
            id="fanchat-heading"
            className="mt-0.5 font-display text-xl font-extrabold tracking-[-0.02em] text-[#142238]"
          >
            Fan chat
          </h2>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#52647D]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#2463DC]" aria-hidden="true" />
          <span>AI moderated</span>
        </span>
      </div>

      {syncState === 'loading' ? (
        <div className="mt-4 space-y-2.5" aria-busy="true">
          {[1, 2].map((n) => (
            <div key={n} className="h-11 animate-pulse rounded-lg bg-[#F0F4FA]" />
          ))}
        </div>
      ) : recent.length === 0 ? (
        <div className="py-6 text-center">
          <MessageSquare className="mx-auto h-6 w-6 text-[#B6C5DC]" aria-hidden="true" />
          <p className="mt-2 text-xs font-semibold text-[#142238]">
            No messages yet
          </p>
          <p className="mt-0.5 text-[11.5px] text-[#52647D]">
            Start the cricket conversation in Fan Zone.
          </p>
        </div>
      ) : (
        <div className="mt-3.5 space-y-3">
          {recent.map((item) => {
            const isOwn = user?.id === item.sender?.id;
            return (
              <article key={item.id} className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[10px] font-bold ${
                    isOwn
                      ? 'bg-[#2463DC] text-white'
                      : 'bg-[#DCE8FC] text-[#142943]'
                  }`}
                >
                  {getInitials(item.sender?.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-bold text-[#142238]">
                      {item.sender?.name}
                      {isOwn && <span className="ml-1 text-[10px] text-[#1F5BD1]">(You)</span>}
                    </span>
                    <span className="shrink-0 text-[10.5px] font-medium text-[#52647D] tabular-nums">
                      {formatTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-[12.5px] leading-snug text-[#52647D]">
                    {item.text}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-4 border-t border-[#EFF3F9] pt-3 text-right">
        <Link
          to="/fan-zone"
          className="text-[11.5px] font-bold text-[#1F5BD1] hover:text-[#101C30] transition-colors"
        >
          Open Fan Zone →
        </Link>
      </div>
    </section>
  );
}
