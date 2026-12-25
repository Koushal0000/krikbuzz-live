import express from 'express';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { resetEnvCache } from '../src/config/env.js';
import { requireAuth, requireRole } from '../src/middleware/auth.middleware.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { User } from '../src/models/User.js';

const TEST_JWT_SECRET = 'krikbuzz-test-secret-key-at-least-32-chars-long';
const TEST_ISSUER = 'krikbuzz-live';
const TEST_AUDIENCE = 'krikbuzz-live-client';

let mongoServer;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.JWT_ISSUER = TEST_ISSUER;
  process.env.JWT_AUDIENCE = TEST_AUDIENCE;
  process.env.BCRYPT_ROUNDS = '4';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.AI_PROVIDER = 'groq';
  resetEnvCache();

  mongoServer = await MongoMemoryServer.create();
  await connectDB(mongoServer.getUri());
  await User.syncIndexes();

  app = createApp();
});

beforeEach(async () => {
  await User.deleteMany({});
});

afterAll(async () => {
  await disconnectDB();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe('Health endpoint', () => {
  it('GET /api/health returns exact contract { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/auth/signup', () => {
  it('creates a fan account, normalizes email, returns token and safe user object', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: '  Cricket Fan  ',
      email: '  FAN@Example.COM  ',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('token');
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'Cricket Fan',
      email: 'fan@example.com',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(res.body.user).not.toHaveProperty('password');

    const dbUser = await User.findById(res.body.user.id).select('+passwordHash');
    expect(dbUser).not.toBeNull();
    expect(dbUser.passwordHash).not.toBe('StrongPassword123!');
    expect(dbUser.passwordHash.startsWith('$2')).toBe(true);
  });

  it('rejects duplicate email registration with 409', async () => {
    const payload = {
      name: 'First Fan',
      email: 'dup@example.com',
      password: 'StrongPassword123!',
    };

    const first = await request(app).post('/api/auth/signup').send(payload);
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/auth/signup')
      .send({ ...payload, email: 'DUP@example.com' });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('handles concurrent duplicate signup race conditions safely', async () => {
    const payload = {
      name: 'Race Fan',
      email: 'race@example.com',
      password: 'StrongPassword123!',
    };

    const results = await Promise.all([
      request(app).post('/api/auth/signup').send(payload),
      request(app).post('/api/auth/signup').send(payload),
    ]);

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('rejects invalid email format', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Fan',
      email: 'not-an-email',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects short password (< 8 characters)', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Fan',
      email: 'short@example.com',
      password: 'short',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects password exceeding bcrypt 72-byte UTF-8 limit', async () => {
    const overLimit = 'a'.repeat(73);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Fan',
      email: 'long@example.com',
      password: overLimit,
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects whitespace-only name', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: '     ',
      email: 'blankname@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('prevents privilege escalation when role=admin is supplied to signup', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Sneaky User',
      email: 'sneaky@example.com',
      password: 'StrongPassword123!',
      role: 'admin',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');

    const dbUser = await User.findOne({ email: 'sneaky@example.com' });
    expect(dbUser).toBeNull();
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Verified Fan',
      email: 'verified@example.com',
      password: 'StrongPassword123!',
    });
  });

  it('authenticates valid credentials and returns token + user without passwordHash', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: 'VERIFIED@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'Verified Fan',
      email: 'verified@example.com',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });

  it('returns identical generic 401 error for wrong password and unknown email', async () => {
    const wrongPassword = await request(app).post('/api/auth/login').send({
      email: 'verified@example.com',
      password: 'WrongPassword999!',
    });
    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'WrongPassword999!',
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error).toBe(unknownEmail.body.error);
    expect(wrongPassword.body.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('Protected routes & Bearer JWT middleware', () => {
  it('returns 401 when Authorization header is missing', async () => {
    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_MISSING');
  });

  it('returns 401 for malformed or invalid Bearer token', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALID');
  });

  it('returns 401 for expired Bearer token', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Expired Fan',
      email: 'expired@example.com',
      password: 'StrongPassword123!',
    });

    const expiredToken = jwt.sign(
      { sub: signup.body.user.id, role: 'fan' },
      TEST_JWT_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: -10,
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }
    );

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_EXPIRED');
  });

  it('returns authenticated user profile for valid Bearer token', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Active Fan',
      email: 'active@example.com',
      password: 'StrongPassword123!',
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signup.body.token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: {
        id: signup.body.user.id,
        name: 'Active Fan',
        email: 'active@example.com',
        role: 'fan',
      },
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });

  it('enforces server-side admin role authorization on protected routes', async () => {
    // Dedicated test harness mounting the real requireAuth + requireRole middleware
    const rbacApp = express();
    rbacApp.post(
      '/admin-only-test',
      requireAuth,
      requireRole('admin'),
      (req, res) => {
        res.status(200).json({ ok: true, actor: req.user.role });
      }
    );
    rbacApp.use(errorHandler);

    const fanSignup = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'regular@example.com',
      password: 'StrongPassword123!',
    });

    const fanRes = await request(rbacApp)
      .post('/admin-only-test')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);

    expect(fanRes.status).toBe(403);
    expect(fanRes.body.code).toBe('FORBIDDEN');

    // Promote user directly in DB to simulate admin provisioning
    await User.findByIdAndUpdate(fanSignup.body.user.id, { role: 'admin' });

    const adminRes = await request(rbacApp)
      .post('/admin-only-test')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);

    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ ok: true, actor: 'admin' });
  });
});

describe('Security hardening checks', () => {
  it('rejects malformed JSON bodies with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": invalid}');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_JSON');
  });

  it('rejects oversized JSON payloads over 16kb with 413', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        name: 'Fan',
        email: 'big@example.com',
        password: 'x'.repeat(20 * 1024),
      });

    expect(res.status).toBe(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
