import bcrypt from 'bcrypt';
import { getEnv } from '../config/env.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { signAccessToken } from '../utils/jwt.js';

// Precomputed dummy hash used to equalize login response time when an email
// does not exist, reducing timing-based account enumeration risk.
const DUMMY_HASH_PROMISE = bcrypt.hash('__krikbuzz_dummy_timing_guard__', 10);

function isDuplicateKeyError(err) {
  return Boolean(err && (err.code === 11000 || err.code === 11001));
}

/**
 * Creates a new fan account. Public signup strictly forces role = 'fan'.
 * Handles duplicate-email race conditions cleanly via MongoDB unique index.
 */
export async function signupUser({ name, email, password }) {
  const env = getEnv();

  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing) {
    throw new AppError(
      'An account with this email already exists.',
      409,
      'EMAIL_ALREADY_EXISTS'
    );
  }

  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);

  let user;
  try {
    user = await User.create({
      name,
      email,
      passwordHash,
      role: 'fan',
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new AppError(
        'An account with this email already exists.',
        409,
        'EMAIL_ALREADY_EXISTS'
      );
    }
    throw err;
  }

  const token = signAccessToken(user);

  return {
    token,
    user: user.toPublicJSON(),
  };
}

/**
 * Authenticates an existing user with constant-time-safe credential checks.
 * Always returns the same generic error for unknown email or wrong password.
 */
export async function loginUser({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user) {
    const dummyHash = await DUMMY_HASH_PROMISE;
    await bcrypt.compare(password, dummyHash);
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const token = signAccessToken(user);

  return {
    token,
    user: user.toPublicJSON(),
  };
}

/**
 * Retrieves an authenticated user's public profile by ID.
 */
export async function getUserById(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User account not found.', 401, 'UNAUTHORIZED');
  }
  return user.toPublicJSON();
}

/**
 * Idempotently provisions an admin account from trusted server-side inputs.
 * Never logs or returns password hashes.
 */
export async function provisionAdminUser({ name, email, password }) {
  const env = getEnv();
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);

  const existing = await User.findOne({ email });
  if (existing) {
    existing.name = name;
    existing.role = 'admin';
    existing.passwordHash = passwordHash;
    await existing.save();
    return { action: 'updated', user: existing.toPublicJSON() };
  }

  const created = await User.create({
    name,
    email,
    passwordHash,
    role: 'admin',
  });

  return { action: 'created', user: created.toPublicJSON() };
}
