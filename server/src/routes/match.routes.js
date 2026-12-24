import { Router } from 'express';
import {
  askQuestionSchema,
  getCommentaryDiagnostics,
  listInningsSummaries,
  postAskMatch,
} from '../controllers/ai.controller.js';
import {
  listChatMessages,
  postChatMessage,
} from '../controllers/chat.controller.js';
import {
  getMatch,
  getMatches,
  getRecentMatchBalls,
  replayBalls,
  simulateDelivery,
} from '../controllers/match.controller.js';
import {
  getMatchLeaderboard,
  getMyPredictionState,
  getPredictionWindowState,
  submitPrediction,
} from '../controllers/prediction.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import {
  createAskRateLimiter,
  createPredictionRateLimiter,
} from '../middleware/rateLimit.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createChatMessageSchema } from '../validators/chat.validators.js';
import { createPredictionSchema } from '../validators/prediction.validators.js';

export function createMatchRouter() {
  const router = Router();
  const predictionLimiter = createPredictionRateLimiter();
  const askLimiter = createAskRateLimiter();

  router.get('/', asyncHandler(getMatches));
  router.get('/:id', asyncHandler(getMatch));
  router.get('/:id/balls', asyncHandler(replayBalls));
  router.get('/:id/balls/recent', asyncHandler(getRecentMatchBalls));
  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(simulateDelivery)
  );

  // Milestone 4: Over predictions & live leaderboard
  router.get('/:id/leaderboard', asyncHandler(getMatchLeaderboard));
  router.get('/:id/predictions/window', asyncHandler(getPredictionWindowState));
  router.get('/:id/predictions/me', requireAuth, asyncHandler(getMyPredictionState));
  router.post(
    '/:id/predictions',
    requireAuth,
    predictionLimiter,
    validateBody(createPredictionSchema),
    asyncHandler(submitPrediction)
  );

  // Milestone 5: Real-time AI-moderated fan chat
  router.get('/:id/chat', asyncHandler(listChatMessages));
  router.post(
    '/:id/chat',
    requireAuth,
    validateBody(createChatMessageSchema),
    asyncHandler(postChatMessage)
  );

  // Milestone 6: Grounded Ask the Match Q&A, innings summaries & commentary diagnostics
  router.post(
    '/:id/ask',
    askLimiter,
    validateBody(askQuestionSchema),
    asyncHandler(postAskMatch)
  );
  router.get('/:id/innings-summaries', asyncHandler(listInningsSummaries));
  router.get(
    '/:id/commentary/diagnostics',
    requireAuth,
    requireRole('admin'),
    asyncHandler(getCommentaryDiagnostics)
  );

  return router;
}
