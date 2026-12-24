import { DeliveryBadge } from './DeliveryBadge.jsx';

function getInitials(name) {
  return String(name || '?')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

/**
 * Snow White Match Pulse strip driven by live persistent match data.
 */
export function MatchPulseBar({ match }) {
  if (!match) return null;

  const recent = (match.recentDeliveries || []).slice(-6);
  const striker = match.striker;
  const nonStriker = match.nonStriker;
  const bowler = match.currentBowler;

  return (
    <section
      aria-label="Match pulse"
      className="border-y border-[#DCE4EF] bg-white"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-3.5 sm:px-6 lg:grid-cols-12 lg:items-center lg:gap-6 lg:px-8">
        {/* Recent Deliveries */}
        <div className="flex flex-wrap items-center gap-3 lg:col-span-5">
          <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#203B60] shrink-0">
            Recent balls
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {recent.length === 0 ? (
              <span className="text-xs text-[#52647D]">Waiting for first delivery...</span>
            ) : (
              recent.map((ball) => (
                <DeliveryBadge
                  key={ball.seq}
                  label={ball.label}
                  spoken={ball.spoken}
                  type={ball.type}
                  onLight
                  size="sm"
                />
              ))
            )}
          </div>
        </div>

        {/* Active Batters & Bowler */}
        <div className="grid grid-cols-1 gap-3.5 border-t border-[#DCE4EF] pt-3.5 sm:grid-cols-3 lg:col-span-7 lg:border-t-0 lg:border-l lg:border-[#DCE4EF] lg:pt-0 lg:pl-6">
          {[
            { batter: striker, onStrike: true },
            { batter: nonStriker, onStrike: false },
          ].map(
            ({ batter, onStrike }) =>
              batter && (
                <div
                  key={batter.playerId}
                  className="flex items-center justify-between gap-2.5 sm:justify-start"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#DCE8FC] font-display text-[11px] font-bold text-[#142943]">
                    {getInitials(batter.name)}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <p className="truncate text-xs font-bold text-[#142238]">
                      {batter.name}
                      {onStrike && (
                        <span className="ml-1 text-[#C9462B]" aria-label="on strike">
                          *
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 font-display text-sm font-extrabold text-[#142238] tabular-nums">
                      {batter.runs}
                      <span className="ml-1 font-sans text-[11px] font-medium text-[#52647D]">
                        ({batter.balls}) · SR {batter.strikeRate?.toFixed(1) ?? '0.0'}
                      </span>
                    </p>
                  </div>
                </div>
              )
          )}

          {bowler && (
            <div className="flex items-center justify-between gap-2.5 sm:justify-start sm:border-l sm:border-[#DCE4EF] sm:pl-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FF795C]/18 font-display text-[11px] font-bold text-[#B33B22]">
                {getInitials(bowler.name)}
              </span>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-xs font-bold text-[#C9462B]">
                  {bowler.name}
                </p>
                <p className="mt-0.5 font-display text-sm font-extrabold text-[#142238] tabular-nums">
                  {bowler.overs}–{bowler.maidens}–{bowler.runsConceded}–{bowler.wickets}
                  <span className="ml-1.5 font-sans text-[11px] font-medium text-[#52647D]">
                    Eco {bowler.economy?.toFixed(2) ?? '0.00'}
                  </span>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
