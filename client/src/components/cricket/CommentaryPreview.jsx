import { Sparkles } from 'lucide-react';
import { DeliveryBadge } from './DeliveryBadge.jsx';

function getBallPresentation(ball) {
  if (ball.extraType === 'wide') {
    return { label: 'Wd', type: 'extra', headline: 'Wide ball' };
  }
  if (ball.extraType === 'no_ball') {
    return { label: 'Nb', type: 'extra', headline: 'No ball · Free hit next' };
  }
  if (ball.wicket) {
    return {
      label: 'W',
      type: 'wicket',
      headline: `${ball.dismissedPlayerName || 'Batter'} · Out (${ball.wicketType})`,
    };
  }
  if (ball.batterRuns === 0) {
    return { label: '•', type: 'dot', headline: `${ball.strikerName} · Dot ball` };
  }
  if (ball.batterRuns === 4) {
    return { label: '4', type: 'four', headline: `${ball.strikerName} · Four runs` };
  }
  if (ball.batterRuns === 6) {
    return { label: '6', type: 'six', headline: `${ball.strikerName} · Six runs` };
  }
  return {
    label: String(ball.batterRuns),
    type: 'run',
    headline: `${ball.strikerName} · ${ball.batterRuns} run${ball.batterRuns === 1 ? '' : 's'}`,
  };
}

function groupBallsByOver(ballsDescending) {
  const groups = [];
  const indexMap = new Map();

  for (const ball of ballsDescending) {
    const key = `${ball.cycleId}-i${ball.innings}-o${ball.over}`;
    let group = indexMap.get(key);
    if (!group) {
      group = {
        key,
        innings: ball.innings,
        overNumber: ball.over + 1,
        cycleId: ball.cycleId,
        runs: 0,
        wickets: 0,
        balls: [],
      };
      indexMap.set(key, group);
      groups.push(group);
    }
    group.balls.push(ball);
    group.runs += ball.totalRuns || 0;
    if (ball.wicket) group.wickets += 1;
  }

  return groups;
}

/**
 * Real deterministic ball-by-ball commentary feed.
 * Honestly labeled as factual match events (never claims AI generation).
 */
export function CommentaryPreview({ balls = [], match, isLoading = false }) {
  const descending = [...balls].sort((a, b) => b.seq - a.seq);
  const groups = groupBallsByOver(descending);
  const aiCount = balls.filter((b) => b.commentarySource === 'ai').length;
  const factualCount = Math.max(0, balls.length - aiCount);

  return (
    <section
      aria-labelledby="commentary-heading"
      className="rounded-2xl border border-[#DCE4EF] bg-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 pb-4 border-b border-[#DCE4EF]">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2463DC]">
            Over by over
          </p>
          <h2
            id="commentary-heading"
            className="mt-0.5 font-display text-2xl font-extrabold tracking-[-0.025em] text-[#142238]"
          >
            Ball-by-ball feed
          </h2>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE4EF] bg-[#F0F4FA] px-3 py-1 text-[11px] font-semibold text-[#42556E]">
          {aiCount > 0 ? (
            <>
              <Sparkles className="h-3 w-3 text-[#2463DC]" aria-hidden="true" />
              <span>
                {aiCount} AI-enriched
                {factualCount > 0 ? ` · ${factualCount} factual` : ''}
              </span>
            </>
          ) : (
            <span>Factual event log</span>
          )}
        </span>
      </div>

      {isLoading && balls.length === 0 ? (
        <div className="mt-5 space-y-4 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex gap-4">
              <div className="h-9 w-9 rounded-full bg-[#E9EEF6]" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-48 rounded bg-[#E9EEF6]" />
                <div className="h-3 w-full max-w-md rounded bg-[#F0F4FA]" />
              </div>
            </div>
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-[#DCE4EF] bg-[#F0F4FA]/70 px-5 py-8 text-center">
          <p className="font-display text-base font-bold text-[#142238]">
            Waiting for the opening delivery
          </p>
          <p className="mt-1 text-xs text-[#52647D]">
            Every ball simulated by the match engine will appear here in sequence order.
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-6">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F0F4FA] px-4 py-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-display text-base font-extrabold text-[#142238] tabular-nums">
                    Over {group.overNumber}
                  </span>
                  <span className="h-1 w-1 rounded-full bg-[#52647D]/50" aria-hidden="true" />
                  <span className="text-xs font-medium text-[#52647D]">
                    {group.innings === 1 ? '1st Innings' : '2nd Innings'}
                  </span>
                </div>
                <span className="text-xs font-bold text-[#203B60] tabular-nums">
                  {group.runs} run{group.runs === 1 ? '' : 's'} · {group.wickets} wicket
                  {group.wickets === 1 ? '' : 's'}
                </span>
              </div>

              <ol className="divide-y divide-[#E9EEF6]">
                {group.balls.map((ball) => {
                  const view = getBallPresentation(ball);
                  return (
                    <li
                      key={ball.seq}
                      className="grid grid-cols-[44px_1fr] gap-3.5 py-3 sm:grid-cols-[52px_42px_1fr] sm:items-start"
                    >
                      <div className="hidden sm:block pt-1.5">
                        <span className="font-display text-sm font-bold text-[#142238] tabular-nums">
                          {ball.oversDisplay}
                        </span>
                      </div>

                      <div className="flex flex-col items-center gap-1">
                        <DeliveryBadge
                          label={view.label}
                          spoken={ball.commentary}
                          type={view.type}
                          onLight
                        />
                        <span className="font-display text-[11px] font-bold text-[#52647D] tabular-nums sm:hidden">
                          {ball.oversDisplay}
                        </span>
                      </div>

                      <div className="min-w-0 pt-0.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="flex flex-wrap items-center gap-1.5 font-sans text-[14px] font-bold leading-snug text-[#142238]">
                            <span>{view.headline}</span>
                            {ball.commentarySource === 'ai' ? (
                              <span
                                title="Enriched by Gemini AI using verified ball data"
                                className="inline-flex items-center gap-0.5 rounded-full bg-[#DCE8FC] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.06em] text-[#1F5BD1]"
                              >
                                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>AI</span>
                              </span>
                            ) : (
                              <span
                                title="Deterministic factual commentary from persisted match event"
                                className="inline-flex items-center rounded-full border border-[#DCE4EF] bg-[#F5F8FC] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.05em] text-[#52647D]"
                              >
                                Factual
                              </span>
                            )}
                          </h3>
                          <span className="text-[11px] font-medium text-[#52647D] tabular-nums">
                            {ball.bowlerName} · #{ball.seq}
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#52647D]">
                          {ball.commentary}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      )}

      {/* Fixture Details Strip */}
      {match && (
        <div className="mt-6 rounded-xl bg-[#F0F4FA] p-4 sm:p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2463DC]">
            Match details
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 text-xs">
            <div>
              <dt className="font-medium text-[#52647D]">Format</dt>
              <dd className="mt-0.5 font-bold text-[#142238]">
                T20 · {match.oversLimit} overs
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#52647D]">Venue</dt>
              <dd className="mt-0.5 font-bold text-[#142238]">{match.venue}</dd>
            </div>
            <div>
              <dt className="font-medium text-[#52647D]">Latest seq</dt>
              <dd className="mt-0.5 font-bold text-[#142238] tabular-nums">
                #{match.lastSeq}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#52647D]">Feed mode</dt>
              <dd className="mt-0.5 font-bold text-[#203B60]">
                Native WebSocket
              </dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
}
