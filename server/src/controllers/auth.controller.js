import {
  getUserById,
  loginUser,
  signupUser,
} from '../services/auth.service.js';

/**
 * POST /api/auth/signup
 */
export async function signup(req, res) {
  const result = await signupUser(req.body);
  res.status(201).json(result);
}

/**
 * POST /api/auth/login
 */
export async function login(req, res) {
  const result = await loginUser(req.body);
  res.status(200).json(result);
}

/**
 * GET /api/auth/me
 * Restores authenticated session using the Bearer JWT.
 */
export async function getMe(req, res) {
  const user = await getUserById(req.user.id);
  res.status(200).json({ user });
}
