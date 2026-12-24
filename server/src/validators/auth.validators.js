import { z } from 'zod';

const MAX_BCRYPT_BYTES = 72;
const MIN_PASSWORD_LENGTH = 8;

const normalizedEmail = z
  .string({ required_error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .min(1, 'Email is required.')
  .max(254, 'Email must be 254 characters or fewer.')
  .email('Please provide a valid email address.');

const passwordRules = z
  .string({ required_error: 'Password is required.' })
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`)
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= MAX_BCRYPT_BYTES,
    `Password must not exceed ${MAX_BCRYPT_BYTES} bytes.`
  );

/**
 * Public signup contract.
 * Uses `.strict()` so unexpected properties (including `role: "admin"`) are rejected
 * immediately instead of being silently ignored or assigned.
 */
export const signupSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required.' })
      .trim()
      .min(1, 'Name cannot be blank or whitespace only.')
      .max(80, 'Name must be 80 characters or fewer.'),
    email: normalizedEmail,
    password: passwordRules,
  })
  .strict();

/**
 * Login contract.
 * Still checks bcrypt byte limit to prevent DoS via oversized password inputs.
 */
export const loginSchema = z
  .object({
    email: normalizedEmail,
    password: z
      .string({ required_error: 'Password is required.' })
      .min(1, 'Password is required.')
      .refine(
        (value) => Buffer.byteLength(value, 'utf8') <= MAX_BCRYPT_BYTES,
        `Password must not exceed ${MAX_BCRYPT_BYTES} bytes.`
      ),
  })
  .strict();

export const adminProvisionSchema = z
  .object({
    name: z
      .string({ required_error: 'ADMIN_NAME is required.' })
      .trim()
      .min(1, 'ADMIN_NAME cannot be blank.')
      .max(80, 'ADMIN_NAME must be 80 characters or fewer.'),
    email: normalizedEmail,
    password: passwordRules,
  })
  .strict();
