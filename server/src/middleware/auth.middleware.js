import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/jwt.js';

function extractBearerToken(authorizationHeader) {
  if (!authorizationHeader || typeof authorizationHeader !== 'string') {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return null;
  }

  return parts[1];
}

/**
 * Requires a valid JWT Bearer token and attaches the live database user to req.user.
 * Loading the user from MongoDB guarantees deleted users or role changes take effect immediately.
 */
export async function requireAuth(req, _res, next) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    return next(
      new AppError('Authentication token is required.', 401, 'TOKEN_MISSING')
    );
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(
        new AppError('Authentication token has expired.', 401, 'TOKEN_EXPIRED')
      );
    }
    return next(
      new AppError('Authentication token is invalid.', 401, 'TOKEN_INVALID')
    );
  }

  if (!payload?.sub || !mongoose.Types.ObjectId.isValid(payload.sub)) {
    return next(
      new AppError('Authentication token is invalid.', 401, 'TOKEN_INVALID')
    );
  }

  try {
    const user = await User.findById(payload.sub);
    if (!user) {
      return next(
        new AppError('Authentication account no longer exists.', 401, 'UNAUTHORIZED')
      );
    }

    req.user = user.toPublicJSON();
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Server-side role-based access control middleware.
 * Must always run after `requireAuth`.
 */
export function requireRole(...allowedRoles) {
  return function enforceRole(req, _res, next) {
    if (!req.user) {
      return next(
        new AppError('Authentication is required.', 401, 'UNAUTHORIZED')
      );
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          'You do not have permission to access this resource.',
          403,
          'FORBIDDEN'
        )
      );
    }

    return next();
  };
}
