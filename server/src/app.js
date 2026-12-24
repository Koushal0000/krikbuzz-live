import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getEnv } from './config/env.js';
import {
  errorHandler,
  notFoundHandler,
} from './middleware/error.middleware.js';
import { createApiRouter } from './routes/index.js';

/**
 * Constructs and configures the Express application without binding to a port.
 * Keeping app creation separate from server startup allows isolated Supertest testing.
 */
export function createApp() {
  const env = getEnv();
  const app = express();

  app.disable('x-powered-by');

  if (env.TRUST_PROXY > 0) {
    app.set('trust proxy', env.TRUST_PROXY);
  }

  // Security headers (relaxed CSP not needed for JSON API)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // Explicit CORS allowlist. Non-browser clients (curl, automated graders, health checks)
  // omit the Origin header and are allowed through.
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, true);
        }
        if (env.allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      maxAge: 600,
    })
  );

  // Strict JSON payload size limit to protect against oversized request DoS.
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));

  app.use('/api', createApiRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
