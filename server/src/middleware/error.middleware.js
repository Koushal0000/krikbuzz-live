import { getEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';

/**
 * Handles unknown API routes with a consistent JSON error payload.
 */
export function notFoundHandler(req, _res, next) {
  next(
    new AppError(
      `Route not found: ${req.method} ${req.originalUrl}`,
      404,
      'NOT_FOUND'
    )
  );
}

/**
 * Centralized Express error handler.
 * Never exposes stack traces or internal database details in production.
 */
export function errorHandler(err, _req, res, _next) {
  let isProduction = true;
  try {
    isProduction = getEnv().NODE_ENV === 'production';
  } catch {
    isProduction = process.env.NODE_ENV === 'production';
  }

  // Malformed JSON request body
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'INVALID_JSON',
    });
  }

  // Oversized request payload
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'Request payload is too large.',
      code: 'PAYLOAD_TOO_LARGE',
    });
  }

  // Mongoose validation error
  if (err?.name === 'ValidationError') {
    const details = Object.values(err.errors || {}).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return res.status(400).json({
      error: 'Validation failed.',
      code: 'VALIDATION_ERROR',
      details,
    });
  }

  // Mongo duplicate key fallback
  if (err?.code === 11000 || err?.code === 11001) {
    return res.status(409).json({
      error: 'A resource with that unique value already exists.',
      code: 'DUPLICATE_RESOURCE',
    });
  }

  // Operational AppError
  if (err instanceof AppError) {
    const payload = {
      error: err.message,
      code: err.code,
    };
    if (err.details) {
      payload.details = err.details;
    }
    return res.status(err.statusCode).json(payload);
  }

  // Unexpected internal failure
  if (!isProduction) {
    console.error('[ServerError]', err);
  } else {
    console.error('[ServerError]', err?.message || 'Unexpected error');
  }

  return res.status(500).json({
    error: 'An unexpected server error occurred.',
    code: 'INTERNAL_ERROR',
  });
}
