import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required').optional(),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().min(1).default('1d'),
  JWT_ISSUER: z.string().min(1).default('krikbuzz-live'),
  JWT_AUDIENCE: z.string().min(1).default('krikbuzz-live-client'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(50).max(30000).default(2500),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .optional(),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  WS_MAX_CONNECTIONS: z.coerce.number().int().min(10).max(10000).default(500),
  WS_MAX_BUFFERED_BYTES: z.coerce.number().int().min(16384).max(16777216).default(512 * 1024),
  WS_MAX_PENDING_BUFFER: z.coerce.number().int().min(10).max(5000).default(500),
  WS_REPLAY_BATCH_SIZE: z.coerce.number().int().min(10).max(1000).default(200),
  AI_PROVIDER: z.enum(['gemini', 'groq', 'openrouter']).default('gemini'),
  AI_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().optional().default(''),
  AI_INTERACTIVE_PROVIDER: z.enum(['gemini', 'groq', 'openrouter']).optional(),
  AI_INTERACTIVE_API_KEY: z.string().optional().default(''),
  AI_INTERACTIVE_MODEL: z.string().optional().default(''),
  AI_COMMENTARY_PROVIDER: z.enum(['gemini', 'groq', 'openrouter']).optional(),
  AI_COMMENTARY_API_KEY: z.string().optional().default(''),
  AI_COMMENTARY_MODEL: z.string().optional().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(8000),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  AI_COMMENTARY_ENABLED: z.enum(['true', 'false']).optional(),
  AI_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(20000),
  AI_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(20).default(5),
  AI_COMMENTARY_MAX_WAIT_MS: z.coerce.number().int().min(500).max(60000).default(12000),
  AI_COMMENTARY_MAX_RPM: z.coerce.number().int().min(1).max(120).default(12),
  AI_COMMENTARY_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  AI_COMMENTARY_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100).default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
});

let cachedEnv = null;

/**
 * Parses and validates environment variables once at startup.
 * Fails fast with descriptive field names without echoing secret values.
 */
export function getEnv() {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const data = parsed.data;

  // Enforce a lower bcrypt floor only in tests so suites stay fast while
  // preventing weak hashing rounds in development or production.
  if (data.NODE_ENV !== 'test' && data.BCRYPT_ROUNDS < 10) {
    throw new Error('BCRYPT_ROUNDS must be at least 10 outside test environments.');
  }

  if (data.NODE_ENV !== 'test' && !data.MONGODB_URI) {
    throw new Error('MONGODB_URI is required outside test environments.');
  }

  const allowedOrigins = data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (data.NODE_ENV === 'production' && allowedOrigins.includes('*')) {
    throw new Error('Wildcard CORS_ORIGIN is not allowed in production.');
  }

  const simulatorEnabled =
    data.SIMULATOR_ENABLED !== undefined
      ? data.SIMULATOR_ENABLED === 'true'
      : data.NODE_ENV !== 'test';

  const commentaryEnabled =
    data.AI_COMMENTARY_ENABLED !== undefined
      ? data.AI_COMMENTARY_ENABLED === 'true'
      : data.NODE_ENV !== 'test';

  cachedEnv = {
    ...data,
    allowedOrigins,
    simulatorEnabled,
    commentaryEnabled,
  };

  return cachedEnv;
}

/**
 * Resets cached config so tests can safely override process.env values.
 */
export function resetEnvCache() {
  cachedEnv = null;
}
