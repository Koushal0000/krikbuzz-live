import { motion } from 'motion/react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PredictionCard } from '../components/cricket/PredictionCard.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { usePredictions } from '../hooks/usePredictions.js';

function statusBadge(pred) {
  if (pred.status === 'pending') {
    return {
      label: 'Pending',
      icon: Clock,
      cls: 'border-[#C7D9F6] bg-[#DCE8FC] text-[#142943]',
    };
  }
  if (pred.status === 'void') {
    return {
      label: 'Void',
      icon: XCircle,
      cls: 'border-[#DCE4EF] bg-[#F0F4FA] text-[#52647D]',
    };
  }
  if (pred.pointsAwarded === 10) {
    return {
      label: 'Exact · +10',
      icon: Sparkles,
      cls: 'border-[#2463DC] bg-[#2463DC] text-white',
    };
  }
  if (pred.pointsAwarded === 3) {
    return {
      label: 'Adjacent · +3',
      icon: CheckCircle2,
      cls: 'border-[#203B60] bg-[#203B60] text-white',
    };
  }
  return {
    label: 'Missed · 0',
    icon: XCircle,
    cls: 'border-[#D63B47]/35 bg-[#FDF1F2] text-[#A32732]',
  };
}

export function PredictionsPage() {
  useDocumentTitle('Over Predictions');
  const { isAuthenticated, user } = useAuth();
  const { stats, history, isLoading } = usePredictions('demo');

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
          <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#FF795C]">
            Over-by-over challenge
          </p>
          <h1 className="mt-1 font-display text-2xl font-extrabold tracking-[-0.025em] sm:text-3xl">
            Predictions &amp; history
          </h1>
          <p className="mt-1 text-sm text-[#B8C7DD]">
            {isAuthenticated
              ? `Live stats and settled calls for ${user.name}.`
              : 'Call the runs bucket for every upcoming over and climb the live leaderboard.'}
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left column: live prediction card + scoring rules */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28 }}
            className="space-y-5 lg:col-span-5 xl:col-span-4"
          >
            <PredictionCard matchId="demo" showHistoryLink={false} />

            <section
              aria-labelledby="scoring-rules-heading"
              className="rounded-2xl border border-[#DCE4EF] bg-white p-5"
            >
              <h2
                id="scoring-rules-heading"
                className="font-display text-base font-extrabold text-[#142238]"
              >
                How scoring works
              </h2>
              <ul className="mt-3 space-y-2.5 text-[13px] text-[#3B516E]">
                <li className="flex items-start justify-between gap-3">
                  <span>Exact bucket match</span>
                  <strong className="shrink-0 font-display text-[#1F5BD1] tabular-nums">+10 pts</strong>
                </li>
                <li className="flex items-start justify-between gap-3">
                  <span>Adjacent bucket (off by one)</span>
                  <strong className="shrink-0 font-display text-[#203B60] tabular-nums">+3 pts</strong>
                </li>
                <li className="flex items-start justify-between gap-3">
                  <span>Non-adjacent (0–5 vs 11+)</span>
                  <strong className="shrink-0 font-display text-[#52647D] tabular-nums">0 pts</strong>
                </li>
              </ul>
              <div className="mt-4 space-y-1.5 border-t border-[#EFF3F9] pt-3 text-xs leading-relaxed text-[#52647D]">
                <p>• Totals include <strong>all team runs</strong> in the over (batter runs, wides, and no-balls).</p>
                <p>• Predictions lock on the <strong>first delivery</strong> of the target over, including wides or no-balls.</p>
                <p>• Incomplete final overs (e.g. all-out mid-over) are marked <strong>Void</strong> with 0 points.</p>
              </div>
            </section>
          </motion.div>

          {/* Right column: personal KPIs + history */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.05 }}
            className="space-y-6 lg:col-span-7 xl:col-span-8"
          >
            {/* Personal Stats Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Total points', value: stats.totalPoints, accent: 'text-[#1F5BD1]' },
                { label: 'Settled', value: stats.settledCount, accent: 'text-[#142238]' },
                { label: 'Exact hit rate', value: `${stats.accuracy}%`, accent: 'text-[#C9462B]' },
                { label: 'Pending', value: stats.pendingCount, accent: 'text-[#203B60]' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-[#DCE4EF] bg-white px-4 py-3.5"
                >
                  <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#52647D]">
                    {stat.label}
                  </p>
                  <p className={`mt-1 font-display text-2xl font-extrabold tabular-nums ${stat.accent}`}>
                    {isAuthenticated ? stat.value : '—'}
                  </p>
                </div>
              ))}
            </div>

            {/* Prediction History */}
            <section
              aria-labelledby="prediction-history-heading"
              className="rounded-2xl border border-[#DCE4EF] bg-white p-5 sm:p-6"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#DCE4EF] pb-3.5">
                <h2
                  id="prediction-history-heading"
                  className="font-display text-lg font-extrabold text-[#142238]"
                >
                  Recent prediction history
                </h2>
                {isAuthenticated && (
                  <span className="text-xs font-medium text-[#52647D]">
                    {history.length} recent
                  </span>
                )}
              </div>

              {!isAuthenticated ? (
                <div className="py-12 text-center">
                  <Target className="mx-auto h-9 w-9 text-[#B6C5DC]" aria-hidden="true" />
                  <p className="mt-3 font-display text-base font-bold text-[#142238]">
                    Sign in to track your predictions
                  </p>
                  <p className="mx-auto mt-1 max-w-sm text-xs text-[#52647D]">
                    Your settled over results, exact accuracy, and cumulative points are saved to your account.
                  </p>
                  <Link
                    to="/login"
                    className="mt-4 inline-flex rounded-full bg-[#2463DC] px-5 py-2 text-xs font-bold text-white hover:bg-[#1A4EC0] transition-colors"
                  >
                    Sign in
                  </Link>
                </div>
              ) : isLoading ? (
                <div className="mt-4 space-y-2.5">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-14 animate-pulse rounded-xl bg-[#F0F4FA]" />
                  ))}
                </div>
              ) : history.length === 0 ? (
                <div className="py-12 text-center">
                  <Target className="mx-auto h-9 w-9 text-[#B6C5DC]" aria-hidden="true" />
                  <p className="mt-3 font-display text-base font-bold text-[#142238]">
                    No predictions yet
                  </p>
                  <p className="mt-1 text-xs text-[#52647D]">
                    Select a run bucket for the upcoming over to get started.
                  </p>
                </div>
              ) : (
                <ul className="mt-3 divide-y divide-[#EFF3F9]">
                  {history.map((pred) => {
                    const badge = statusBadge(pred);
                    const Icon = badge.icon;
                    return (
                      <li
                        key={pred.id}
                        className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-display text-sm font-extrabold text-[#142238] tabular-nums">
                            Innings {pred.innings} · Over {pred.over}{' '}
                            <span className="ml-1.5 text-xs font-semibold text-[#52647D]">
                              ({pred.cycleId})
                            </span>
                          </p>
                          <p className="mt-0.5 text-xs text-[#52647D]">
                            Predicted <strong className="text-[#142238]">{pred.bucket} runs</strong>
                            {pred.status === 'settled' && (
                              <>
                                {' '}· Actual{' '}
                                <strong className="text-[#142238]">
                                  {pred.actualRuns} runs ({pred.actualBucket})
                                </strong>
                              </>
                            )}
                            {pred.status === 'void' && (
                              <> · Over could not complete</>
                            )}
                          </p>
                        </div>

                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border px-3 py-1 text-[11px] font-bold sm:self-center ${badge.cls}`}
                        >
                          <Icon className="h-3 w-3" aria-hidden="true" />
                          <span>{badge.label}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
