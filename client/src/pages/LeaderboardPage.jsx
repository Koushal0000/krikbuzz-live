import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLeaderboard } from '../hooks/useLeaderboard.js';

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

const PODIUM_STYLES = {
  1: {
    ring: 'border-[#FF795C] bg-[#FFF8F6]',
    badge: 'bg-[#FF795C] text-[#101C30]',
    avatar: 'bg-[#101C30] text-white',
    order: 'sm:order-2 sm:-translate-y-2',
  },
  2: {
    ring: 'border-[#3878F2] bg-[#F5F9FF]',
    badge: 'bg-[#3878F2] text-white',
    avatar: 'bg-[#203B60] text-white',
    order: 'sm:order-1',
  },
  3: {
    ring: 'border-[#C7D9F6] bg-white',
    badge: 'bg-[#DCE8FC] text-[#142943]',
    avatar: 'bg-[#DCE8FC] text-[#142943]',
    order: 'sm:order-3',
  },
};

export function LeaderboardPage() {
  useDocumentTitle('Live Leaderboard');
  const { user } = useAuth();
  const [scope, setScope] = useState('all');

  const { leaderboard, totalParticipants, cycleId, isLoading, error } = useLeaderboard(
    'demo',
    { scope, limit: 50 }
  );

  const showPodium = leaderboard.length >= 3;
  const showLowParticipationHighlight = leaderboard.length > 0 && leaderboard.length < 3;
  const podiumEntries = showPodium ? leaderboard.slice(0, 3) : [];
  const rankBadgeStyle = (rank) => {
    if (rank === 1) return 'bg-[#FF795C]/18 text-[#9E2F18] border border-[#FF795C]/40';
    if (rank === 2) return 'bg-[#3878F2]/14 text-[#1A4EC0] border border-[#3878F2]/35';
    if (rank === 3) return 'bg-[#DCE8FC] text-[#142943] border border-[#C7D9F6]';
    return 'bg-[#F0F4FA] text-[#52647D] border border-transparent';
  };

  return (
    <div className="min-h-[calc(100vh-140px)] bg-[#F0F4FA]">
      {/* Dark Broadcast Sub-Header */}
      <div className="bg-[#101C30] text-white">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C6D5EB] hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Match Centre</span>
          </Link>

          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FF795C]">
                Realtime standings
              </p>
              <h1 className="mt-1 flex items-center gap-2.5 font-display text-2xl font-extrabold tracking-[-0.025em] sm:text-3xl">
                <span>Live leaderboard</span>
                <Trophy className="h-6 w-6 text-[#FF795C]" aria-hidden="true" />
              </h1>
              <p className="mt-1 text-sm text-[#B8C7DD]">
                {scope === 'all'
                  ? 'Cumulative points across all demo match cycles.'
                  : `Current match cycle standings${cycleId ? ` (${cycleId})` : ''}.`}
              </p>
            </div>

            {/* Scope Toggle */}
            <div
              role="group"
              aria-label="Leaderboard scope"
              className="inline-flex shrink-0 rounded-full border border-white/15 bg-white/10 p-1"
            >
              {[
                { id: 'all', label: 'All cycles' },
                { id: 'cycle', label: 'Current cycle' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={scope === opt.id}
                  onClick={() => setScope(opt.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                    scope === opt.id
                      ? 'bg-[#3878F2] text-white'
                      : 'text-[#C6D5EB] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-7 sm:px-6 lg:px-8">
        {isLoading ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-14 animate-pulse rounded-xl bg-white" />
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-[#D63B47]/35 bg-[#FDF1F2] p-6 text-center text-sm font-medium text-[#A32732]"
          >
            {error}
          </div>
        ) : leaderboard.length === 0 ? (
          <section className="rounded-2xl border border-[#DCE4EF] bg-white px-6 py-14 text-center">
            <Trophy className="mx-auto h-10 w-10 text-[#B6C5DC]" aria-hidden="true" />
            <h2 className="mt-3 font-display text-lg font-extrabold text-[#142238]">
              No ranked fans yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-[#52647D]">
              Once the first over prediction settles, real standings appear here automatically in realtime.
            </p>
            <Link
              to="/predictions"
              className="mt-5 inline-flex rounded-full bg-[#2463DC] px-5 py-2 text-xs font-bold text-white hover:bg-[#1A4EC0] transition-colors"
            >
              Make a prediction
            </Link>
          </section>
        ) : (
          <div className="space-y-6">
            {/* Top-3 Podium — rendered ONLY when >= 3 real participants exist */}
            {showPodium && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
                {podiumEntries.map((entry) => {
                  const style = PODIUM_STYLES[entry.rank];
                  const isYou = user?.id === entry.userId;
                  return (
                    <motion.div
                      key={entry.userId}
                      layout="position"
                      transition={{ duration: 0.2 }}
                      className={`rounded-2xl border p-5 text-center ${style.ring} ${style.order}`}
                    >
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 font-display text-[11px] font-extrabold ${style.badge}`}
                      >
                        #{entry.rank}
                      </span>
                      <div
                        aria-hidden="true"
                        className={`mx-auto mt-3 flex h-12 w-12 items-center justify-center rounded-full font-display text-sm font-extrabold ${style.avatar}`}
                      >
                        {getInitials(entry.displayName)}
                      </div>
                      <p className="mt-2.5 truncate font-display text-base font-extrabold text-[#142238]">
                        {entry.displayName}
                        {isYou && (
                          <span className="ml-1 text-[10px] font-bold uppercase text-[#1F5BD1]">
                            (You)
                          </span>
                        )}
                      </p>
                      <p className="mt-1 font-display text-2xl font-extrabold text-[#142238] tabular-nums">
                        {entry.totalPoints}{' '}
                        <span className="text-xs font-semibold text-[#52647D]">pts</span>
                      </p>
                      <p className="mt-0.5 text-xs text-[#52647D] tabular-nums">
                        {entry.exactPredictions} exact · {entry.accuracy}% hit rate
                      </p>
                    </motion.div>
                  );
                })}
              </div>
            )}

            {/* Low-Participation Top-Ranked Spotlight (1–2 real participants, zero fakes) */}
            {showLowParticipationHighlight && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {leaderboard.map((entry) => {
                  const style = PODIUM_STYLES[entry.rank] || PODIUM_STYLES[3];
                  const isYou = user?.id === entry.userId;
                  return (
                    <motion.div
                      key={entry.userId}
                      layout="position"
                      transition={{ duration: 0.2 }}
                      className={`flex items-center gap-3.5 rounded-2xl border p-4 ${style.ring}`}
                    >
                      <div
                        aria-hidden="true"
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-sm font-extrabold ${style.avatar}`}
                      >
                        {getInitials(entry.displayName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 font-display text-[10px] font-extrabold ${style.badge}`}
                          >
                            #{entry.rank}
                          </span>
                          {isYou && (
                            <span className="text-[10px] font-bold uppercase text-[#1F5BD1]">
                              You
                            </span>
                          )}
                        </div>
                        <p className="mt-1 truncate font-display text-sm font-extrabold text-[#142238]">
                          {entry.displayName}
                        </p>
                        <p className="text-[11px] font-medium text-[#52647D] tabular-nums">
                          {entry.totalPoints} pts · {entry.exactPredictions} exact · {entry.totalPredictions} settled
                        </p>
                      </div>
                    </motion.div>
                  );
                })}

                <Link
                  to="/predictions"
                  className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#B7C9E6] bg-white/80 p-4 text-center hover:border-[#3878F2] hover:bg-white transition-colors"
                >
                  <p className="font-display text-sm font-extrabold text-[#142238]">
                    Claim a podium spot
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#52647D]">
                    {leaderboard.length === 1
                      ? '2 spots open in the top 3'
                      : '1 spot open in the top 3'}
                  </p>
                  <span className="mt-2 inline-flex rounded-full bg-[#2463DC] px-3 py-1 text-[11px] font-bold text-white">
                    Predict next over →
                  </span>
                </Link>
              </div>
            )}

            {/* Full Standings Table (Desktop) & Stacked Rows (Mobile) */}
            <section className="overflow-hidden rounded-2xl border border-[#DCE4EF] bg-white">
              <div className="flex items-center justify-between border-b border-[#DCE4EF] px-5 py-3.5">
                <h2 className="font-display text-base font-extrabold text-[#142238]">
                  Standings
                </h2>
                <span className="text-xs font-medium text-[#52647D] tabular-nums">
                  {totalParticipants} participant{totalParticipants === 1 ? '' : 's'}
                </span>
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#F5F9FF] text-[11px] font-bold uppercase tracking-[0.08em] text-[#52647D]">
                    <tr>
                      <th className="px-5 py-3">Rank</th>
                      <th className="px-3 py-3">Fan</th>
                      <th className="px-3 py-3 text-right">Settled</th>
                      <th className="px-3 py-3 text-right">Exact</th>
                      <th className="px-3 py-3 text-right">Adj</th>
                      <th className="px-3 py-3 text-right">Accuracy</th>
                      <th className="px-5 py-3 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F9]">
                    {leaderboard.map((entry) => {
                      const isYou = user?.id === entry.userId;
                      return (
                        <tr
                          key={entry.userId}
                          className={isYou ? 'bg-[#DCE8FC]/55' : 'hover:bg-[#F9FBFE]'}
                        >
                          <td className="px-5 py-3">
                            <span
                              className={`inline-flex min-w-[34px] justify-center rounded-full px-2 py-0.5 font-display text-xs font-extrabold tabular-nums ${rankBadgeStyle(entry.rank)}`}
                            >
                              #{entry.rank}
                            </span>
                          </td>
                          <td className="px-3 py-3 font-semibold text-[#142238]">
                            <span className="inline-flex items-center gap-2.5">
                              <span
                                aria-hidden="true"
                                className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F0F4FA] font-display text-[11px] font-bold text-[#203B60]"
                              >
                                {getInitials(entry.displayName)}
                              </span>
                              <span>{entry.displayName}</span>
                              {isYou && (
                                <span className="rounded-full bg-[#2463DC] px-2 py-0.5 text-[10px] font-bold text-white">
                                  You
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-[#52647D]">
                            {entry.totalPredictions}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-[#1F5BD1] font-semibold">
                            {entry.exactPredictions}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-[#203B60]">
                            {entry.adjacentPredictions}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-[#52647D]">
                            {entry.accuracy}%
                          </td>
                          <td className="px-5 py-3 text-right font-display text-base font-extrabold text-[#142238] tabular-nums">
                            {entry.totalPoints}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile rows (zero horizontal overflow) */}
              <ul className="divide-y divide-[#EFF3F9] sm:hidden">
                {leaderboard.map((entry) => {
                  const isYou = user?.id === entry.userId;
                  return (
                    <li
                      key={entry.userId}
                      className={`flex items-center gap-3 px-4 py-3 ${
                        isYou ? 'bg-[#DCE8FC]/55' : ''
                      }`}
                    >
                      <span className="w-7 shrink-0 font-display text-sm font-extrabold text-[#142238] tabular-nums">
                        #{entry.rank}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-[#142238]">
                          {entry.displayName}
                          {isYou && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase text-[#1F5BD1]">
                              You
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#52647D] tabular-nums">
                          {entry.exactPredictions} exact · {entry.accuracy}% · {entry.totalPredictions} settled
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="font-display text-lg font-extrabold text-[#142238] tabular-nums">
                          {entry.totalPoints}
                        </span>
                        <span className="block text-[10px] font-semibold uppercase text-[#52647D]">
                          pts
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
