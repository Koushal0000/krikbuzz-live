import {
  getTeamConfig,
  MAX_LEGAL_BALLS,
  PLAYER_BY_ID,
} from '../cricket/cricketConstants.js';
import {
  calculateRunRate,
  calculateRequiredRunRate,
  calculateStrikeRate,
  calculateEconomy,
  formatOvers,
  getLeadingWicketTaker,
  getTopScorer,
  roundTo,
} from '../cricket/statistics.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { AppError } from '../utils/errors.js';

function getTopScorersTied(battingStats = [], topRuns = 0) {
  if (!battingStats.length || topRuns <= 0) return [];
  return battingStats
    .filter((b) => (b.runs || 0) === topRuns)
    .sort((a, b) => a.balls - b.balls || a.battingOrder - b.battingOrder);
}

function getTopWicketTakersTied(bowlingStats = [], topWickets = 0) {
  if (!bowlingStats.length || topWickets <= 0) return [];
  return bowlingStats
    .filter((b) => (b.wickets || 0) === topWickets)
    .sort((a, b) => a.runsConceded - b.runsConceded);
}

/**
 * Captures a single, internally consistent logical match snapshot and builds
 * deterministic, ID-keyed cricket evidence facts + structured facts for grounded
 * AI Q&A and transparent deterministic fallback.
 *
 * All Ball queries are strictly bounded by `seq <= asOfSeq` and `cycleId` so
 * live simulator ticks during an LLM call never cause contradictory answers.
 */
export async function buildConsistentMatchContext(matchId) {
  const matchDoc = await Match.findOne({ matchId }).lean();
  if (!matchDoc) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const asOfSeq = matchDoc.lastSeq;
  const asOfTimestamp = (matchDoc.updatedAt || new Date()).toISOString();
  const battingTeam = getTeamConfig(matchDoc.battingTeamId);
  const bowlingTeam = getTeamConfig(matchDoc.bowlingTeamId);

  const [lastBall, boundaryAgg] = await Promise.all([
    Ball.findOne({
      matchId,
      cycleId: matchDoc.cycleId,
      seq: { $lte: asOfSeq },
    })
      .sort({ seq: -1 })
      .lean(),
    Ball.aggregate([
      {
        $match: {
          matchId,
          cycleId: matchDoc.cycleId,
          innings: matchDoc.innings,
          seq: { $lte: asOfSeq },
        },
      },
      {
        $group: {
          _id: null,
          fours: { $sum: { $cond: [{ $eq: ['$batterRuns', 4] }, 1, 0] } },
          sixes: { $sum: { $cond: [{ $eq: ['$batterRuns', 6] }, 1, 0] } },
          dotBalls: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$totalRuns', 0] },
                    { $eq: ['$legalBall', true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  const currentBatting = matchDoc.battingStats || [];
  const currentBowling = matchDoc.bowlingStats || [];
  const topScorer = getTopScorer(currentBatting);
  const topScorersTied = topScorer ? getTopScorersTied(currentBatting, topScorer.runs) : [];
  const leadingWicketTaker = getLeadingWicketTaker(currentBowling);
  const topBowlersTied = leadingWicketTaker
    ? getTopWicketTakersTied(currentBowling, leadingWicketTaker.wickets)
    : [];

  const runRate = roundTo(calculateRunRate(matchDoc.totalRuns, matchDoc.legalBalls), 2);
  const requiredRunRate =
    matchDoc.innings === 2
      ? roundTo(
          calculateRequiredRunRate(matchDoc.target, matchDoc.totalRuns, matchDoc.legalBalls, MAX_LEGAL_BALLS),
          2
        )
      : null;

  const ballsRemaining = Math.max(0, MAX_LEGAL_BALLS - matchDoc.legalBalls);
  const runsNeeded =
    matchDoc.innings === 2 && matchDoc.target !== null
      ? Math.max(0, matchDoc.target - matchDoc.totalRuns)
      : null;

  const lastCompletedOver =
    matchDoc.overHistory && matchDoc.overHistory.length > 0
      ? matchDoc.overHistory[matchDoc.overHistory.length - 1]
      : null;

  const bStats = boundaryAgg[0] || { fours: 0, sixes: 0, dotBalls: 0 };

  const evidence = [
    {
      id: 'current_score',
      fact: `${battingTeam.name} (${battingTeam.code}) vs ${bowlingTeam.name} (${bowlingTeam.code}), Innings ${matchDoc.innings}: ${matchDoc.totalRuns}/${matchDoc.wickets} in ${formatOvers(matchDoc.legalBalls)} overs (${matchDoc.legalBalls} legal balls bowled, ${ballsRemaining} legal balls remaining).`,
    },
    {
      id: 'run_rate',
      fact: `Current run rate is ${runRate} runs per over.${requiredRunRate !== null ? ` Required run rate is ${requiredRunRate}.` : ''}`,
    },
    {
      id: 'extras',
      fact: `Extras in current innings: ${matchDoc.extras?.total || 0} total (${matchDoc.extras?.wides || 0} wides, ${matchDoc.extras?.noBalls || 0} no-balls).`,
    },
    {
      id: 'boundaries',
      fact: `Boundaries in current innings: ${bStats.fours} fours, ${bStats.sixes} sixes (${bStats.fours + bStats.sixes} total boundaries), and ${bStats.dotBalls} dot balls.`,
    },
    {
      id: 'partnership',
      fact: `Current partnership: ${matchDoc.partnership?.runs || 0} runs off ${matchDoc.partnership?.balls || 0} legal balls between ${PLAYER_BY_ID[matchDoc.strikerId]?.name || matchDoc.strikerId} and ${PLAYER_BY_ID[matchDoc.nonStrikerId]?.name || matchDoc.nonStrikerId}.`,
    },
  ];

  if (matchDoc.innings === 2 && matchDoc.target !== null) {
    evidence.push({
      id: 'chase_target',
      fact: `Chase target is ${matchDoc.target}. ${battingTeam.name} need ${runsNeeded} more runs in ${ballsRemaining} legal balls.`,
    });
  }

  let topScorerDetail = null;
  if (topScorer) {
    const sr = roundTo(calculateStrikeRate(topScorer.runs, topScorer.balls), 1);
    const tiedText =
      topScorersTied.length > 1
        ? ` Tied at ${topScorer.runs} runs with: ${topScorersTied.map((b) => `${b.name} (${b.runs} off ${b.balls})`).join(', ')}.`
        : '';
    topScorerDetail = { ...topScorer, strikeRate: sr, tiedCount: topScorersTied.length, tiedNames: topScorersTied.map((b) => b.name) };
    evidence.push({
      id: 'leading_scorer',
      fact: `Leading run scorer in current innings (Innings ${matchDoc.innings}, ${battingTeam.name}): ${topScorer.name} with ${topScorer.runs} runs off ${topScorer.balls} balls (SR ${sr}, ${topScorer.fours} fours, ${topScorer.sixes} sixes, ${topScorer.isOut ? 'out' : 'not out'}).${tiedText}`,
    });
  }

  let topBowlerDetail = null;
  if (leadingWicketTaker) {
    const econ = roundTo(calculateEconomy(leadingWicketTaker.runsConceded, leadingWicketTaker.legalBalls), 2);
    const tiedText =
      topBowlersTied.length > 1
        ? ` Tied on ${leadingWicketTaker.wickets} wicket(s) with: ${topBowlersTied.map((b) => `${b.name} (${b.wickets}/${b.runsConceded})`).join(', ')}.`
        : '';
    topBowlerDetail = { ...leadingWicketTaker, economy: econ, tiedCount: topBowlersTied.length, tiedNames: topBowlersTied.map((b) => b.name) };
    evidence.push({
      id: 'leading_wicket_taker',
      fact: `Leading wicket taker in current innings (Innings ${matchDoc.innings}, ${bowlingTeam.name}): ${leadingWicketTaker.name} with ${leadingWicketTaker.wickets} wicket(s) for ${leadingWicketTaker.runsConceded} runs in ${formatOvers(leadingWicketTaker.legalBalls)} overs (econ ${econ}).${tiedText}`,
    });
  }

  if (lastCompletedOver) {
    evidence.push({
      id: 'last_over',
      fact: `Last completed over (Over ${lastCompletedOver.overNumber}): ${lastCompletedOver.runs} runs (${lastCompletedOver.batterRuns || 0} batter runs, ${lastCompletedOver.extraRuns || 0} extras; ${lastCompletedOver.wides || 0} wides, ${lastCompletedOver.noBalls || 0} no-balls), ${lastCompletedOver.wickets} wicket(s), bowled by ${PLAYER_BY_ID[lastCompletedOver.bowlerId]?.name || lastCompletedOver.bowlerId}.`,
    });
  }

  if (lastBall) {
    evidence.push({
      id: 'last_ball',
      fact: `Most recent delivery (seq #${lastBall.seq}, over ${formatOvers(lastBall.resultingLegalBalls)}): ${PLAYER_BY_ID[lastBall.bowlerId]?.name || lastBall.bowlerId} to ${PLAYER_BY_ID[lastBall.strikerId]?.name || lastBall.strikerId} — ${lastBall.totalRuns} total run(s)${lastBall.extraType ? ` (${lastBall.extraType})` : ''}${lastBall.wicket ? `, WICKET (${lastBall.wicketType} - ${PLAYER_BY_ID[lastBall.dismissedPlayerId]?.name || ''})` : ''}. Score: ${lastBall.resultingScore}/${lastBall.resultingWickets}.`,
    });
  }

  // Overall match leaders across BOTH innings when first innings is completed
  let matchTopScorer = topScorerDetail
    ? { ...topScorerDetail, innings: matchDoc.innings, teamName: battingTeam.name }
    : null;
  let matchTopBowler = topBowlerDetail
    ? { ...topBowlerDetail, innings: matchDoc.innings, teamName: bowlingTeam.name }
    : null;

  if (matchDoc.firstInningsSummary) {
    const fi = matchDoc.firstInningsSummary;
    const fiTeam = getTeamConfig(fi.teamId);
    const fiBowlTeam = getTeamConfig(fi.bowlingTeamId);
    const fiTop = getTopScorer(fi.battingStats || []);
    const fiBowler = getLeadingWicketTaker(fi.bowlingStats || []);
    evidence.push({
      id: 'first_innings_summary',
      fact: `First innings summary: ${fiTeam.name} scored ${fi.totalRuns}/${fi.wickets} in ${formatOvers(fi.legalBalls)} overs.${fiTop ? ` Top scorer: ${fiTop.name} (${fiTop.runs} off ${fiTop.balls}).` : ''}${fiBowler ? ` Best bowler: ${fiBowler.name} (${fiBowler.wickets}/${fiBowler.runsConceded}).` : ''}`,
    });

    if (fiTop) {
      const fiSr = roundTo(calculateStrikeRate(fiTop.runs, fiTop.balls), 1);
      const fiEntry = { ...fiTop, strikeRate: fiSr, innings: 1, teamName: fiTeam.name };
      if (!matchTopScorer || fiEntry.runs > matchTopScorer.runs || (fiEntry.runs === matchTopScorer.runs && fiEntry.balls < matchTopScorer.balls)) {
        matchTopScorer = fiEntry;
      }
      evidence.push({
        id: 'match_top_scorer',
        fact: `Overall match top scorer across both innings: ${matchTopScorer.name} (${matchTopScorer.teamName}, Innings ${matchTopScorer.innings}) with ${matchTopScorer.runs} runs off ${matchTopScorer.balls} balls (SR ${matchTopScorer.strikeRate}).${topScorer && matchTopScorer.innings === 1 ? ` Current innings (Innings 2) leader is ${topScorer.name} with ${topScorer.runs} runs off ${topScorer.balls} balls.` : ''}`,
      });
    }

    if (fiBowler) {
      const fiEcon = roundTo(calculateEconomy(fiBowler.runsConceded, fiBowler.legalBalls), 2);
      const fiBEntry = { ...fiBowler, economy: fiEcon, innings: 1, teamName: fiBowlTeam.name };
      if (!matchTopBowler || fiBEntry.wickets > matchTopBowler.wickets || (fiBEntry.wickets === matchTopBowler.wickets && fiBEntry.runsConceded < matchTopBowler.runsConceded)) {
        matchTopBowler = fiBEntry;
      }
      evidence.push({
        id: 'match_leading_wicket_taker',
        fact: `Overall match leading wicket taker across both innings: ${matchTopBowler.name} (${matchTopBowler.teamName}, Innings ${matchTopBowler.innings}) with ${matchTopBowler.wickets} wicket(s) for ${matchTopBowler.runsConceded} runs in ${formatOvers(matchTopBowler.legalBalls)} overs (econ ${matchTopBowler.economy}).`,
      });
    }
  }

  if (matchDoc.lastMatchResult) {
    evidence.push({
      id: 'previous_cycle_result',
      fact: `Previous completed match cycle (${matchDoc.lastMatchResult.cycleId}): ${matchDoc.lastMatchResult.summary} (${matchDoc.lastMatchResult.firstInningsScore} vs ${matchDoc.lastMatchResult.secondInningsScore}).`,
    });
  }

  return {
    snapshot: {
      matchId: matchDoc.matchId,
      cycleId: matchDoc.cycleId,
      innings: matchDoc.innings,
      asOfSeq,
      asOfTimestamp,
      venue: matchDoc.venue,
      tournament: matchDoc.tournament,
    },
    evidence,
    facts: {
      battingTeam: battingTeam.name,
      bowlingTeam: bowlingTeam.name,
      innings: matchDoc.innings,
      totalRuns: matchDoc.totalRuns,
      wickets: matchDoc.wickets,
      overs: formatOvers(matchDoc.legalBalls),
      legalBalls: matchDoc.legalBalls,
      ballsRemaining,
      target: matchDoc.target,
      runsNeeded,
      runRate,
      requiredRunRate,
      extras: matchDoc.extras || { wides: 0, noBalls: 0, total: 0 },
      boundaries: bStats,
      topScorer: topScorerDetail,
      matchTopScorer,
      leadingWicketTaker: topBowlerDetail,
      matchTopBowler,
      lastCompletedOver,
      hasFirstInningsSummary: Boolean(matchDoc.firstInningsSummary),
    },
  };
}
