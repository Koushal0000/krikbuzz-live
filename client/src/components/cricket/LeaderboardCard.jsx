import { Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.js';
import { useLeaderboard } from '../../hooks/useLeaderboard.js';

const RANK_ACCENTS = {
  1: { bar: 'bg-[#FF795C]', num: 'text-[#C9462B]', avatar: 'bg-[#101C30] text-white' },
  2: { bar: 'bg-[#3878F2]', num: 'text-[#1F5BD1]', avatar: 'bg-[#203B60] text-white' },
  3: { bar: 'bg-[#86AEF7]', num: 'text-[#203B60]', avatar: 'bg-[#DCE8FC] text-[#142943]' },
};

function getInitials(name = '') {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'CF';
}

/**
 * Compact live leaderboard card on Match Centre backed strictly by real
 * settled MongoDB predictions and WebSocket updates. Zero fake participants.
 */
export function LeaderboardCard({ matchId = 'demo' }) {
  const { user } = useAuth();
  const { leaderboard, totalParticipants, isLoading, error } = useLeaderboard(matchId, {
    scope: 'all',
    limit: 5,
  });

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-[#DCE4EF] bg-white p-5 text-[#142238]"
    >
      <div className="flex items-end justify-between gap-2 border-b border-[#DCE4EF] pb-3.5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2463DC]">
            Live standings
          </p>
          <h2
            id="leaderboard-heading"
            className="mt-0.5 flex items-center gap-2 font-display text-xl font-extrabold tracking-[-0.02em] text-[#142238]"
          >
            <span>Leaderboard</span>
            <Trophy className="h-4.5 w-4.5 text-[#C9462B]" aria-hidden="true" />
          </h2>
        </div>
        <span className="text-[11px] font-semibold text-[#52647D]">
          {totalParticipants > 0 ? `${totalParticipants} ranked` : 'All cycles'}
        </span>
      </div>

      {isLoading ? (
        <div className="mt-3 space-y-2.5" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-11 animate-pulse rounded-lg bg-[#F0F4FA]" />
          ))}
        </div>
      ) : error ? (
        <p className="mt-4 text-xs font-medium text-[#A32732]">{error}</p>
      ) : leaderboard.length === 0 ? (
        <div className="py-7 text-center">
          <Trophy className="mx-auto h-7 w-7 text-[#B6C5DC]" aria-hidden="true" />
          <p className="mt-2 text-[13px] font-semibold text-[#142238]">
            No settled predictions yet
          </p>
          <p className="mt-1 text-xs text-[#52647D]">
            Predict an upcoming over to claim the #1 spot when it settles.
          </p>
        </div>
      ) : (
        <ol className="mt-3 divide-y divide-[#EFF3F9]">
          {leaderboard.map((entry) => {
            const accent = RANK_ACCENTS[entry.rank];
            const isCurrentUser = user?.id === entry.userId;
            const isLeader = entry.rank === 1;

            return (
              <li
                key={entry.userId}
                className={`relative flex items-center gap-3 overflow-hidden py-2.5 pl-2 pr-1 ${
                  isCurrentUser
                    ? 'my-1 rounded-lg border-b-0 bg-[#DCE8FC]/65 px-2.5'
                    : isLeader
                    ? 'my-1 rounded-lg border-b-0 bg-[#F5F9FF] px-2.5'
                    : ''
                }`}
              >
                {accent && (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-1.5 left-0 w-[3px] rounded-full ${accent.bar}`}
                  />
                )}

                <span
                  className={`w-6 shrink-0 pl-1 font-display text-sm font-extrabold tabular-nums ${
                    accent ? accent.num : 'text-[#52647D]'
                  }`}
                >
                  {String(entry.rank).padStart(2, '0')}
                </span>

                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold ${
                    accent ? accent.avatar : 'bg-[#F0F4FA] text-[#203B60]'
                  }`}
                >
                  {getInitials(entry.displayName)}
                </span>

                <div className="min-w-0 flex-1 leading-tight">
                  <p className="truncate text-[13px] font-bold text-[#142238]">
                    {entry.displayName}
                    {isCurrentUser && (
                      <span className="ml-1.5 text-[10px] font-bold uppercase tracking-[0.06em] text-[#1F5BD1]">
                        You
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#52647D] tabular-nums">
                    {entry.accuracy}% exact · {entry.totalPredictions} settled
                  </p>
                </div>

                <div className="shrink-0 text-right leading-none">
                  <span className="font-display text-lg font-extrabold text-[#142238] tabular-nums">
                    {entry.totalPoints}
                  </span>
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[#52647D]">
                    pts
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-3.5 border-t border-[#EFF3F9] pt-3 text-right">
        <Link
          to="/leaderboard"
          className="text-[11.5px] font-bold text-[#1F5BD1] hover:text-[#101C30] transition-colors"
        >
          Full leaderboard →
        </Link>
      </div>
    </section>
  );
}
