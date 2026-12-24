import {
  createPrediction,
  getLeaderboard,
  getMatchPredictionWindow,
  getUserPredictionState,
} from '../services/prediction.service.js';
import { AppError } from '../utils/errors.js';
import { leaderboardQuerySchema } from '../validators/prediction.validators.js';

const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,40}$/;

function validateMatchIdParam(rawId) {
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!MATCH_ID_REGEX.test(matchId)) {
    throw new AppError('Invalid match identifier.', 400, 'INVALID_MATCH_ID');
  }
  return matchId;
}

export async function submitPrediction(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const { innings, over, bucket, cycleId } = req.validatedBody ?? req.body;

  const result = await createPrediction({
    userId: req.user.id,
    matchId,
    innings,
    over,
    bucket,
    cycleId: cycleId ?? null,
  });

  res.status(201).json(result);
}

export async function getMatchLeaderboard(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const parsed = leaderboardQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new AppError(
      parsed.error.issues[0]?.message || 'Invalid leaderboard query parameters.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const data = await getLeaderboard({
    matchId,
    scope: parsed.data.scope,
    limit: parsed.data.limit ?? 50,
  });

  res.status(200).json(data);
}

export async function getPredictionWindowState(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const window = await getMatchPredictionWindow(matchId);
  res.status(200).json({ window });
}

export async function getMyPredictionState(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const state = await getUserPredictionState({
    userId: req.user.id,
    matchId,
  });
  res.status(200).json(state);
}
