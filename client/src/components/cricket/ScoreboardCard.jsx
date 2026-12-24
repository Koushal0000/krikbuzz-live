import { MapPin } from 'lucide-react';
import { StadiumBackdrop } from './StadiumBackdrop.jsx';
import { TeamCrest } from './TeamCrest.jsx';

function formatStatNumber(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return Number(val).toFixed(decimals);
}

/**
 * Broadcast scoreboard wired to the real persistent match snapshot.
 * Preserves the exact Arctic Blue & Coral visual composition.
 */
export function ScoreboardCard({ match, isLoading = false }) {
  if (isLoading && !match) {
    return (
      <section
        aria-label="Loading scoreboard"
        className="relative overflow-hidden rounded-2xl bg-[#142943] p-6 sm:p-8 shadow-[0_20px_50px_-24px_rgba(16,28,48,0.45)]"
      >
        <div className="animate-pulse space-y-6">
          <div className="flex justify-between">
            <div className="h-3.5 w-48 rounded bg-white/15" />
            <div className="h-3.5 w-28 rounded bg-white/15" />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:items-center">
            <div className="flex items-center gap-3.5">
              <div className="h-14 w-14 rounded-xl bg-white/12" />
              <div className="space-y-2">
                <div className="h-3 w-24 rounded bg-white/12" />
                <div className="h-6 w-36 rounded bg-white/18" />
              </div>
            </div>
            <div className="flex flex-col items-start lg:items-center space-y-2">
              <div className="h-14 w-36 rounded bg-white/20" />
              <div className="h-3 w-24 rounded bg-white/15" />
            </div>
            <div className="flex items-center gap-3.5 lg:justify-end">
              <div className="space-y-2 lg:items-end">
                <div className="h-3 w-20 rounded bg-white/12" />
                <div className="h-6 w-36 rounded bg-white/18" />
              </div>
              <div className="h-14 w-14 rounded-xl bg-white/12" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 border-t border-white/12 pt-4 sm:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-1.5">
                <div className="h-3 w-20 rounded bg-white/12" />
                <div className="h-6 w-16 rounded bg-white/18" />
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (!match) {
    return null;
  }

  const oversLimit = match.oversLimit || 20;
  const maxLegalBalls = oversLimit * 6;
  const progressPercent = Math.min(
    100,
    Math.round(((match.legalBalls || 0) / maxLegalBalls) * 100)
  );

  const isChase = match.innings === 2 && match.target !== null;
  const lastFiveDisplay = match.lastFiveOvers
    ? `${match.lastFiveOvers.runs} / ${match.lastFiveOvers.wickets}`
    : '0 / 0';
  const partnershipDisplay = match.partnership
    ? `${match.partnership.runs} (${match.partnership.balls})`
    : '0 (0)';

  return (
    <section
      aria-labelledby="scoreboard-heading"
      className="relative overflow-hidden rounded-2xl bg-[#142943] shadow-[0_20px_50px_-24px_rgba(16,28,48,0.45)]"
    >
      <StadiumBackdrop className="absolute inset-0 h-full w-full opacity-95" />
      <div aria-hidden="true" className="scoreboard-scrim absolute inset-0" />

      <div
        aria-hidden="true"
        className="relative z-10 h-[3px] w-full bg-gradient-to-r from-[#3878F2] via-[#7CA8FF] to-[#FF795C]"
      />

      {/* Top Meta Strip */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-5 pt-4 sm:px-7">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold tracking-[0.06em] text-[#DCE8FC]">
          <span className="text-white">{match.tournament}</span>
          <span className="h-1 w-1 rounded-full bg-[#FF795C]" aria-hidden="true" />
          <span className="text-[#C8D8EE]">Cycle {match.cycleNumber}</span>
          {match.isFreeHit && (
            <span className="rounded-full bg-[#FF795C] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#101C30]">
              Free hit
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C8D8EE]">
          <MapPin className="h-3.5 w-3.5 text-[#FF795C]" aria-hidden="true" />
          <span>{match.venue}</span>
        </span>
      </div>

      {/* Main Broadcast Face-off */}
      <div className="relative z-10 grid grid-cols-1 gap-5 px-5 py-5 sm:px-7 sm:py-6 lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-8">
        {/* Batting Team */}
        <div className="flex items-center gap-3.5 min-w-0">
          <TeamCrest
            code={match.battingTeam.code}
            accent={match.battingTeam.accent}
            variant={match.battingTeam.crestStyle}
            size="lg"
          />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#DCE8FC]">
              {match.innings === 1 ? '1st Innings' : '2nd Innings'} · Batting
            </p>
            <h2
              id="scoreboard-heading"
              className="font-display text-xl font-extrabold leading-tight tracking-[-0.02em] text-white sm:text-2xl"
            >
              {match.battingTeam.name}
            </h2>
          </div>
        </div>

        {/* Center Score */}
        <div className="flex flex-col items-start lg:min-w-[235px] lg:items-center lg:text-center">
          <div className="flex items-baseline gap-1 font-display font-extrabold leading-none tracking-[-0.03em] text-white tabular-nums">
            <span className="text-[52px] sm:text-[62px] xl:text-[68px]">
              {match.totalRuns}
            </span>
            <span className="text-[34px] font-semibold text-[#A9BEDB] sm:text-[42px]">
              /
            </span>
            <span className="text-[44px] text-[#FF795C] sm:text-[52px] xl:text-[56px]">
              {match.wickets}
            </span>
          </div>

          <p className="mt-1.5 text-xs font-semibold tracking-[0.06em] text-[#DCE8FC] tabular-nums">
            {match.overs} / {oversLimit}.0 overs
          </p>

          <div
            className="mt-2.5 w-full max-w-[220px]"
            aria-label={`Innings progress: ${progressPercent} percent`}
          >
            <div className="h-[4px] w-full overflow-hidden rounded-full bg-white/16">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3878F2] to-[#FF795C] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {isChase && (
            <p className="mt-2 text-xs font-semibold text-[#FF9B85] tabular-nums">
              Need {match.runsNeeded} runs in {match.ballsRemaining} balls · Target {match.target}
            </p>
          )}
        </div>

        {/* Bowling / Opposing Team */}
        <div className="flex items-center gap-3.5 border-t border-white/12 pt-4 min-w-0 lg:flex-row-reverse lg:border-t-0 lg:pt-0 lg:text-right">
          <TeamCrest
            code={match.bowlingTeam.code}
            accent={match.bowlingTeam.accent}
            variant={match.bowlingTeam.crestStyle}
            size="lg"
          />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#B8CBE3]">
              {isChase && match.firstInningsSummary
                ? `1st inns: ${match.firstInningsSummary.totalRuns}/${match.firstInningsSummary.wickets} (${match.firstInningsSummary.overs})`
                : 'Yet to bat'}
            </p>
            <p className="font-display text-xl font-extrabold leading-tight tracking-[-0.02em] text-[#E6EEF9] sm:text-2xl">
              {match.bowlingTeam.name}
            </p>
          </div>
        </div>
      </div>

      {/* Supporting Stats Ribbon */}
      <div className="relative z-10 border-t border-white/12 bg-[#101C30]/55 px-5 py-3.5 backdrop-blur-sm sm:px-7">
        <dl className="grid grid-cols-2 gap-y-3 sm:grid-cols-4 sm:gap-y-0 sm:divide-x sm:divide-white/14">
          <div className="sm:pr-6">
            <dt className="text-[11px] font-medium text-[#B8CBE3]">Current run rate</dt>
            <dd className="mt-0.5 font-display text-xl font-bold text-white tabular-nums">
              {formatStatNumber(match.runRate, 2)}
            </dd>
          </div>

          <div className="sm:px-6">
            <dt className="text-[11px] font-medium text-[#B8CBE3]">
              {isChase ? 'Required run rate' : 'Projected total'}
            </dt>
            <dd className="mt-0.5 font-display text-xl font-bold text-[#FF9B85] tabular-nums">
              {isChase
                ? formatStatNumber(match.requiredRunRate, 2)
                : match.legalBalls > 0
                ? match.projectedTotal
                : '—'}
            </dd>
          </div>

          <div className="sm:px-6">
            <dt className="text-[11px] font-medium text-[#B8CBE3]">Partnership</dt>
            <dd className="mt-0.5 font-display text-xl font-bold text-white tabular-nums">
              {partnershipDisplay}
            </dd>
          </div>

          <div className="sm:pl-6">
            <dt className="text-[11px] font-medium text-[#B8CBE3]">Last 5 overs</dt>
            <dd className="mt-0.5 font-display text-xl font-bold text-white tabular-nums">
              {lastFiveDisplay}
            </dd>
          </div>
        </dl>

        {match.lastMatchResult && (
          <p className="mt-3 border-t border-white/10 pt-2.5 text-[11px] font-medium text-[#C8D8EE]">
            Previous cycle: <strong className="text-white">{match.lastMatchResult.summary}</strong>{' '}
            ({match.lastMatchResult.firstInningsScore} vs {match.lastMatchResult.secondInningsScore})
          </p>
        )}
      </div>
    </section>
  );
}
