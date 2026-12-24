import { Router } from 'express';
import { createAuthRouter } from './auth.routes.js';
import healthRoutes from './health.routes.js';
import { createMatchRouter } from './match.routes.js';

export function createApiRouter() {
  const router = Router();

  router.use('/health', healthRoutes);
  router.use('/auth', createAuthRouter());
  router.use('/matches', createMatchRouter());

  // Future milestone routes will be mounted here:
  // - /matches/:id/predictions, /matches/:id/leaderboard (Milestone 4)
  // - /matches/:id/chat, /matches/:id/ask (Milestone 5)

  return router;
}
