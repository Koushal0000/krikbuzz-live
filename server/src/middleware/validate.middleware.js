import { AppError } from '../utils/errors.js';

/**
 * Validates and replaces req.body with the parsed, normalized Zod output.
 */
export function validateBody(schema) {
  return function validateRequestBody(req, _res, next) {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : 'body',
        message: issue.message,
      }));

      return next(
        new AppError('Validation failed.', 400, 'VALIDATION_ERROR', details)
      );
    }

    req.body = result.data;
    return next();
  };
}
