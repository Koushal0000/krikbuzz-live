import {
  getTeamConfig,
  MAX_LEGAL_BALLS,
  PLAYER_BY_ID,
} from '../cricket/cricketConstants.js';
import {
  calculateRunRate,
  calculateRequiredRunRate,
  formatOvers,
  getLeadingWicketTaker,
  getTopScorer,
  roundTo,
} from '../cricket/statistics.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { AppError } from '../utils/errors.js';

/**
 * Captures a single, internally consistent logical match snapshot and builds
 * deterministic, ID-keyed cricket evidence facts for grounded AI Q&A.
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

  const topScorer = getTopScorer(matchDoc.battingStats || []);
  const leadingWicketTaker = getLeadingWicketTaker(matchDoc.bowlingStats || []);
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

  if (topScorer) {
    evidence.push({
      id: 'leading_scorer',
      fact: `Leading run scorer in current innings: ${topScorer.name} with ${topScorer.runs} runs off ${topScorer.balls} balls (${topScorer.fours} fours, ${topScorer.sixes} sixes, ${topScorer.isOut ? 'out' : 'not out'}).`,
    });
  }

  if (leadingWicketTaker) {
    evidence.push({
      id: 'leading_wicket_taker',
      fact: `Leading wicket taker in current innings: ${leadingWicketTaker.name} with ${leadingWicketTaker.wickets} wicket(s) for ${leadingWicketTaker.runsConceded} runs in ${formatOvers(leadingWicketTaker.legalBalls)} overs.`,
    });
  }

  if (lastCompletedOver) {
    evidence.push({
      id: 'last_over',
      fact: `Last completed over (Over ${lastCompletedOver.overNumber}): ${lastCompletedOver.runs} runs (${lastCompletedOver.batterRuns || 0} batter runs, ${lastCompletedOver.extraRuns || 0} extras), ${lastCompletedOver.wickets} wicket(s), bowled by ${PLAYER_BY_ID[lastCompletedOver.bowlerId]?.name || lastCompletedOver.bowlerId}.`,
    });
  }

  if (lastBall) {
    evidence.push({
      id: 'last_ball',
      fact: `Most recent delivery (seq #${lastBall.seq}, over ${formatOvers(lastBall.resultingLegalBalls)}): ${PLAYER_BY_ID[lastBall.bowlerId]?.name || lastBall.bowlerId} to ${PLAYER_BY_ID[lastBall.strikerId]?.name || lastBall.strikerId} — ${lastBall.totalRuns} total run(s)${lastBall.extraType ? ` (${lastBall.extraType})` : ''}${lastBall.wicket ? `, WICKET (${lastBall.wicketType} - ${PLAYER_BY_ID[lastBall.dismissedPlayerId]?.name || ''})` : ''}. Score: ${lastBall.resultingScore}/${lastBall.resultingWickets}.`,
    });
  }

  if (matchDoc.firstInningsSummary) {
    const fi = matchDoc.firstInningsSummary;
    const fiTeam = getTeamConfig(fi.teamId);
    const fiTop = getTopScorer(fi.battingStats || []);
    const fiBowler = getLeadingWicketTaker(fi.bowlingStats || []);
    evidence.push({
      id: 'first_innings_summary',
      fact: `First innings summary: ${fiTeam.name} scored ${fi.totalRuns}/${fi.wickets} in ${formatOvers(fi.legalBalls)} overs.${fiTop ? ` Top scorer: ${fiTop.name} (${fiTop.runs} off ${fiTop.balls}).` : ''}${fiBowler ? ` Best bowler: ${fiBowler.name} (${fiBowler.wickets}/${fiBowler.runsConceded}).` : ''}`,
    });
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
  };
}
