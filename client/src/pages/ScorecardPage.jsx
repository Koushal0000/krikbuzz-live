import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StadiumBackdrop } from '../components/cricket/StadiumBackdrop.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLiveMatch } from '../hooks/useLiveMatch.js';

function InningsScorecard({
  title,
  scoreDisplay,
  oversDisplay,
  runRate,
  extras,
  battingStats = [],
  bowlingStats = [],
  fallOfWickets = [],
  strikerId,
  nonStrikerId,
}) {
  return (
    <section className="rounded-2xl border border-[#DCE4EF] bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4EF] bg-[#F0F4FA] px-5 py-4 sm:px-6">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#142238]">
            {title}
          </h2>
          <p className="mt-0.5 text-xs font-medium text-[#52647D] tabular-nums">
            Run rate {Number(runRate ?? 0).toFixed(2)}
          </p>
        </div>

        <div className="text-right font-display tabular-nums">
          <span className="text-2xl font-extrabold text-[#142238]">
            {scoreDisplay}
          </span>
          <span className="ml-2 text-xs font-semibold text-[#52647D]">
            ({oversDisplay} ov)
          </span>
        </div>
      </div>

      {/* Batting Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[#DCE4EF] text-[11px] font-bold uppercase tracking-[0.08em] text-[#52647D]">
              <th scope="col" className="py-3 pl-5 pr-3 sm:pl-6">Batter</th>
              <th scope="col" className="py-3 px-2 hidden sm:table-cell">Status</th>
              <th scope="col" className="py-3 px-2 text-right">R</th>
              <th scope="col" className="py-3 px-2 text-right">B</th>
              <th scope="col" className="py-3 px-2 text-right hidden sm:table-cell">4s</th>
              <th scope="col" className="py-3 px-2 text-right hidden sm:table-cell">6s</th>
              <th scope="col" className="py-3 pl-2 pr-5 text-right sm:pr-6">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF3F9]">
            {battingStats.map((batter) => {
              const atCrease =
                batter.playerId === strikerId || batter.playerId === nonStrikerId;
              const hasPlayed = batter.balls > 0 || batter.isOut || atCrease;
              if (!hasPlayed) return null;

              return (
                <tr
                  key={batter.playerId}
                  className={atCrease && !batter.isOut ? 'bg-[#F5F9FF]' : ''}
                >
                  <td className="py-2.5 pl-5 pr-3 sm:pl-6">
                    <span className="font-semibold text-[#142238]">
                      {batter.name}
                      {batter.playerId === strikerId && !batter.isOut && (
                        <span className="ml-1 text-[#C9462B]" aria-label="on strike">
                          *
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] text-[#465A73] sm:hidden">
                      {batter.dismissalText}
                      {(batter.fours > 0 || batter.sixes > 0) && (
                        <span className="ml-1.5 font-medium text-[#203B60] tabular-nums">
                          · {batter.fours}×4, {batter.sixes}×6
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-xs text-[#52647D] hidden sm:table-cell">
                    {batter.dismissalText}
                  </td>
                  <td className="py-2.5 px-2 text-right font-display font-extrabold text-[#142238] tabular-nums">
                    {batter.runs}
                  </td>
                  <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums">
                    {batter.balls}
                  </td>
                  <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums hidden sm:table-cell">
                    {batter.fours}
                  </td>
                  <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums hidden sm:table-cell">
                    {batter.sixes}
                  </td>
                  <td className="py-2.5 pl-2 pr-5 text-right text-xs font-semibold text-[#203B60] tabular-nums sm:pr-6">
                    {Number(batter.strikeRate ?? 0).toFixed(1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Extras & Total Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE4EF] bg-[#F8FAFD] px-5 py-3 text-xs sm:px-6">
        <span className="text-[#52647D]">
          <strong className="text-[#142238]">Extras:</strong> {extras?.total ?? 0}{' '}
          (wd {extras?.wides ?? 0}, nb {extras?.noBalls ?? 0})
        </span>
        <span className="font-display font-extrabold text-[#142238] tabular-nums">
          Total: {scoreDisplay} ({oversDisplay} ov)
        </span>
      </div>

      {/* Fall of Wickets */}
      {fallOfWickets.length > 0 && (
        <div className="border-t border-[#DCE4EF] px-5 py-3 text-xs text-[#52647D] sm:px-6">
          <span className="font-bold text-[#142238]">Fall of wickets: </span>
          {fallOfWickets.map((fow, idx) => (
            <span key={`${fow.wicketNumber}-${fow.playerId}`} className="tabular-nums">
              {idx > 0 ? ', ' : ''}
              {fow.score}/{fow.wicketNumber} ({fow.playerName}, {fow.overs})
            </span>
          ))}
        </div>
      )}

      {/* Bowling Table */}
      <div className="border-t border-[#DCE4EF]">
        <div className="bg-[#F0F4FA]/70 px-5 py-2.5 sm:px-6">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#2463DC]">
            Bowling
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#DCE4EF] text-[11px] font-bold uppercase tracking-[0.08em] text-[#52647D]">
                <th scope="col" className="py-2.5 pl-5 pr-3 sm:pl-6">Bowler</th>
                <th scope="col" className="py-2.5 px-2 text-right">O</th>
                <th scope="col" className="py-2.5 px-2 text-right">M</th>
                <th scope="col" className="py-2.5 px-2 text-right">R</th>
                <th scope="col" className="py-2.5 px-2 text-right">W</th>
                <th scope="col" className="py-2.5 pl-2 pr-5 text-right sm:pr-6">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFF3F9]">
              {bowlingStats
                .filter((b) => b.legalBalls > 0 || b.runsConceded > 0)
                .map((bowler) => (
                  <tr key={bowler.playerId}>
                    <td className="py-2.5 pl-5 pr-3 font-semibold text-[#142238] sm:pl-6">
                      {bowler.name}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums">
                      {bowler.overs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums">
                      {bowler.maidens}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#52647D] tabular-nums">
                      {bowler.runsConceded}
                    </td>
                    <td className="py-2.5 px-2 text-right font-display font-extrabold text-[#C9462B] tabular-nums">
                      {bowler.wickets}
                    </td>
                    <td className="py-2.5 pl-2 pr-5 text-right text-xs font-semibold text-[#203B60] tabular-nums sm:pr-6">
                      {Number(bowler.economy ?? 0).toFixed(2)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

const SCORECARD_STATUS_LABELS = {
  connecting: 'Connecting…',
  catching_up: 'Catching up…',
  live: 'Live simulation',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  unavailable: 'Data unavailable',
};

export function ScorecardPage() {
  useDocumentTitle('Scorecard');
  const { match, connectionState, isLoading, error, isStale, retry } = useLiveMatch();

  return (
    <div className="w-full">
      <section className="relative overflow-hidden bg-[#142943] py-10 text-white sm:py-12">
        <StadiumBackdrop className="absolute inset-0 h-full w-full opacity-70" />
        <div aria-hidden="true" className="scoreboard-scrim absolute inset-0" />

        <div className="relative z-10 mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#DCE8FC] hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Match Centre</span>
          </Link>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#FF9B85]">
                Full match scorecard
              </p>
              <h1 className="mt-1 font-display text-3xl font-extrabold tracking-[-0.03em] text-white sm:text-4xl">
                {match
                  ? `${match.battingTeam.name} vs ${match.bowlingTeam.name}`
                  : 'Scorecard'}
              </h1>
              {match && (
                <p className="mt-1 text-xs font-medium text-[#D2DFEF]">
                  {match.tournament} · {match.venue} · Cycle {match.cycleNumber}
                </p>
              )}
            </div>

            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-semibold text-[#DCE8FC]"
            >
              {SCORECARD_STATUS_LABELS[connectionState] || 'Connecting…'}
            </span>
          </div>
        </div>
      </section>

      <section className="bg-[#F0F4FA] py-8 sm:py-10">
        <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-6 lg:px-8">
          {(isStale || error) && match && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FF795C]/45 bg-[#FFF4F1] px-4 py-2.5 text-xs text-[#8E321D]"
            >
              <span>
                {error
                  ? `Showing last saved scorecard while reconnecting (${error}).`
                  : 'Connection interrupted. Reconnecting and catching up automatically.'}
              </span>
              <button
                type="button"
                onClick={retry}
                className="font-bold underline cursor-pointer"
              >
                Reconnect
              </button>
            </div>
          )}

          {isLoading && !match ? (
            <div className="rounded-2xl border border-[#DCE4EF] bg-white p-8 animate-pulse space-y-4">
              <div className="h-6 w-56 rounded bg-[#E9EEF6]" />
              <div className="h-4 w-full rounded bg-[#F0F4FA]" />
              <div className="h-4 w-full rounded bg-[#F0F4FA]" />
              <div className="h-4 w-2/3 rounded bg-[#F0F4FA]" />
            </div>
          ) : !match ? (
            <div
              role="alert"
              className="rounded-2xl border border-[#DCE4EF] bg-white px-6 py-12 text-center"
            >
              <AlertTriangle className="mx-auto h-9 w-9 text-[#D63B47]" aria-hidden="true" />
              <h2 className="mt-3 font-display text-xl font-extrabold text-[#142238]">
                Scorecard unavailable
              </h2>
              <p className="mt-1 text-sm text-[#52647D]">{error}</p>
              <Button variant="primary" size="md" onClick={retry} className="mt-5 rounded-full">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Try again</span>
              </Button>
            </div>
          ) : (
            <>
              <InningsScorecard
                title={`${match.battingTeam.name} — ${
                  match.innings === 1 ? '1st Innings' : '2nd Innings (Current)'
                }`}
                scoreDisplay={`${match.totalRuns}/${match.wickets}`}
                oversDisplay={match.overs}
                runRate={match.runRate}
                extras={match.extras}
                battingStats={match.battingStats}
                bowlingStats={match.bowlingStats}
                fallOfWickets={match.fallOfWickets}
                strikerId={match.striker?.playerId}
                nonStrikerId={match.nonStriker?.playerId}
              />

              {match.firstInningsSummary && (
                <InningsScorecard
                  title={`${match.firstInningsSummary.teamName} — 1st Innings`}
                  scoreDisplay={`${match.firstInningsSummary.totalRuns}/${match.firstInningsSummary.wickets}`}
                  oversDisplay={match.firstInningsSummary.overs}
                  runRate={match.firstInningsSummary.runRate}
                  extras={match.firstInningsSummary.extras}
                  battingStats={match.firstInningsSummary.battingStats}
                  bowlingStats={match.firstInningsSummary.bowlingStats}
                  fallOfWickets={match.firstInningsSummary.fallOfWickets}
                />
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
