import { motion } from 'motion/react';
import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AskTheMatchCard } from '../components/cricket/AskTheMatchCard.jsx';
import { CommentaryPreview } from '../components/cricket/CommentaryPreview.jsx';
import { FanChatCard } from '../components/cricket/FanChatCard.jsx';
import { LeaderboardCard } from '../components/cricket/LeaderboardCard.jsx';
import { MatchPulseBar } from '../components/cricket/MatchPulseBar.jsx';
import { PredictionCard } from '../components/cricket/PredictionCard.jsx';
import { ScoreboardCard } from '../components/cricket/ScoreboardCard.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLiveMatch } from '../hooks/useLiveMatch.js';

const CONNECTION_STATUS_UI = {
  connecting: { label: 'Connecting…', dot: 'bg-[#52647D]' },
  catching_up: { label: 'Catching up…', dot: 'bg-[#2463DC]' },
  live: { label: 'Live simulation', dot: 'bg-[#C9462B]' },
  reconnecting: { label: 'Reconnecting…', dot: 'bg-[#D63B47]' },
  offline: { label: 'Offline', dot: 'bg-[#D63B47]' },
  unavailable: { label: 'Data unavailable', dot: 'bg-[#D63B47]' },
};

export function MatchCentrePage() {
  useDocumentTitle('Match Centre');
  const { user, isAuthenticated } = useAuth();
  const { match, balls, connectionState, isLoading, error, isStale, retry } = useLiveMatch();
  const statusUi = CONNECTION_STATUS_UI[connectionState] || CONNECTION_STATUS_UI.connecting;

  return (
    <div className="w-full">
      {/* BAND 1: Arctic Mist Intro + Atlantic Blue Live Simulation Scoreboard */}
      <div className="bg-[#F0F4FA] pb-6 pt-5 sm:pb-7 sm:pt-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
            className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between"
          >
            <div>
              <h1 className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.03em] text-[#142238] sm:text-[32px]">
                Every ball.{' '}
                <span className="text-[#2463DC]">Every moment.</span>
              </h1>
              <p className="mt-1 text-[13px] text-[#52647D] sm:text-sm">
                Continuous fictional T20 match simulation powered by persistent deliveries.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C7D9F6] bg-[#DCE8FC] px-3 py-1 text-[11px] font-bold text-[#142943]"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full transition-colors duration-300 ${statusUi.dot}`}
                />
                <span>{statusUi.label}</span>
              </span>

              {isAuthenticated ? (
                <span className="text-xs font-medium text-[#52647D]">
                  Signed in as <strong className="text-[#142238]">{user.name}</strong>
                </span>
              ) : (
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1F5BD1] hover:text-[#101C30] transition-colors"
                >
                  <span>Join the match</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
          </motion.div>

          {/* Reconnect / Error Banner (never replaces valid scoreboard with fake scores) */}
          {(isStale || error) && match && (
            <div
              role="status"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FF795C]/45 bg-[#FFF4F1] px-4 py-2.5 text-xs text-[#8E321D]"
            >
              <span className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#C9462B]" aria-hidden="true" />
                <span>
                  {connectionState === 'offline'
                    ? 'You appear to be offline. Showing last received score.'
                    : error
                    ? `Showing last known score while reconnecting (${error}).`
                    : 'Connection interrupted. Reconnecting and catching up automatically.'}
                </span>
              </span>
              <button
                type="button"
                onClick={retry}
                className="inline-flex items-center gap-1 font-bold text-[#8E321D] underline cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reconnect</span>
              </button>
            </div>
          )}

          {/* Initial Unavailable Error State */}
          {!match && !isLoading && error ? (
            <section
              role="alert"
              className="rounded-2xl border border-[#DCE4EF] bg-white px-6 py-12 text-center"
            >
              <AlertTriangle
                className="mx-auto h-9 w-9 text-[#D63B47]"
                aria-hidden="true"
              />
              <h2 className="mt-3 font-display text-xl font-extrabold text-[#142238]">
                Match data unavailable
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-[#52647D]">
                {error}
              </p>
              <Button variant="primary" size="md" onClick={retry} className="mt-5 rounded-full">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Try again</span>
              </Button>
            </section>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.34, delay: 0.04, ease: 'easeOut' }}
            >
              <ScoreboardCard match={match} isLoading={isLoading} />
            </motion.div>
          )}
        </div>
      </div>

      {/* BAND 2: Snow White Match Pulse Strip */}
      <MatchPulseBar match={match} />

      {/* BAND 3: Arctic Mist Main Content Canvas (65 / 35) */}
      <div className="bg-[#F0F4FA] text-[#142238]">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 sm:py-9 lg:px-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-7">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.36, delay: 0.08, ease: 'easeOut' }}
              className="lg:col-span-7 xl:col-span-8"
            >
              <CommentaryPreview balls={balls} match={match} isLoading={isLoading} />
            </motion.div>

            {/* Sidebar: Live Predictions, Leaderboard, Ask the Match & Fan Chat */}
            <motion.aside
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.36, delay: 0.12, ease: 'easeOut' }}
              className="space-y-6 lg:col-span-5 xl:col-span-4"
            >
              <PredictionCard matchId="demo" />
              <LeaderboardCard matchId="demo" />
              <AskTheMatchCard matchId="demo" />
              <FanChatCard matchId="demo" />
            </motion.aside>
          </div>
        </div>
      </div>
    </div>
  );
}
