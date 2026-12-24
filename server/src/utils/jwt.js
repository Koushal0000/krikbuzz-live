import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';

const JWT_ALGORITHM = 'HS256';

/**
 * Signs a short-lived Bearer access token with explicit algorithm, issuer, and audience.
 * Never embeds sensitive fields like password hashes.
 */
export function signAccessToken(user) {
  const env = getEnv();

  return jwt.sign(
    {
      sub: user.id ?? user._id.toString(),
      role: user.role,
    },
    env.JWT_SECRET,
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: env.JWT_EXPIRES_IN,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
}

/**
 * Verifies a Bearer token enforcing the exact signing algorithm, issuer, audience,
 * and expiration claim. Throws JsonWebTokenError or TokenExpiredError on failure.
 */
export function verifyAccessToken(token) {
  const env = getEnv();

  return jwt.verify(token, env.JWT_SECRET, {
    algorithms: [JWT_ALGORITHM],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    clockTolerance: 0,
  });
}
