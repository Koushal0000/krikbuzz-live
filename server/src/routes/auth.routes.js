import { Router } from 'express';
import { getMe, login, signup } from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { createAuthRateLimiter } from '../middleware/rateLimit.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { loginSchema, signupSchema } from '../validators/auth.validators.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export function createAuthRouter() {
  const router = Router();
  const authLimiter = createAuthRateLimiter();

  router.post('/signup', authLimiter, validateBody(signupSchema), asyncHandler(signup));
  router.post('/login', authLimiter, validateBody(loginSchema), asyncHandler(login));
  router.get('/me', requireAuth, asyncHandler(getMe));

  return router;
}
