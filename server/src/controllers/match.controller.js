import {
  getBallsSince,
  getMatchById,
  getRecentBalls,
  listMatches,
} from '../services/match.service.js';
import { simulateOneDelivery } from '../services/simulator.service.js';
import { AppError } from '../utils/errors.js';
import {
  matchIdParamSchema,
  recentBallsQuerySchema,
  replayQuerySchema,
} from '../validators/match.validators.js';

function parseMatchId(req) {
  const parsed = matchIdParamSchema.safeParse(req.params);
  if (!parsed.success) {
    throw new AppError(
      parsed.error.issues[0]?.message || 'Invalid match ID.',
      400,
      'INVALID_MATCH_ID'
    );
  }
  return parsed.data.id;
}

/**
 * GET /api/matches
 */
export async function getMatches(_req, res) {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

/**
 * GET /api/matches/:id
 */
export async function getMatch(req, res) {
  const matchId = parseMatchId(req);
  const match = await getMatchById(matchId);
  res.status(200).json({ match });
}

/**
 * GET /api/matches/:id/balls?since=<seq>
 * Exact competition replay contract: `{ balls: [...] }`
 */
export async function replayBalls(req, res) {
  const matchId = parseMatchId(req);
  const parsedQuery = replayQuerySchema.safeParse(req.query);

  if (!parsedQuery.success) {
    throw new AppError(
      parsedQuery.error.issues[0]?.message || 'Invalid query parameter "since".',
      400,
      'INVALID_SINCE',
      parsedQuery.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'since',
        message: issue.message,
      }))
    );
  }

  const balls = await getBallsSince(matchId, parsedQuery.data.since);
  res.status(200).json({ balls });
}

/**
 * GET /api/matches/:id/balls/recent?limit=30
 * Bounded recent deliveries endpoint used by the UI for initial hydration.
 */
export async function getRecentMatchBalls(req, res) {
  const matchId = parseMatchId(req);
  const parsedQuery = recentBallsQuerySchema.safeParse(req.query);

  if (!parsedQuery.success) {
    throw new AppError(
      parsedQuery.error.issues[0]?.message || 'Invalid query parameter "limit".',
      400,
      'INVALID_LIMIT'
    );
  }

  const data = await getRecentBalls(matchId, parsedQuery.data.limit);
  res.status(200).json(data);
}

/**
 * POST /api/matches/:id/simulate
 * Admin-only manual delivery trigger sharing the exact serialized simulation path.
 */
export async function simulateDelivery(req, res) {
  const matchId = parseMatchId(req);
  const result = await simulateOneDelivery({ matchId });
  res.status(201).json(result);
}
