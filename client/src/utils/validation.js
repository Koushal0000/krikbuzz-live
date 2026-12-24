const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BCRYPT_BYTES = 72;
const MIN_PASSWORD_LENGTH = 8;

const textEncoder = new TextEncoder();

export function getUtf8ByteLength(value) {
  return textEncoder.encode(value).length;
}

export function validateEmail(email) {
  const trimmed = String(email ?? '').trim();
  if (!trimmed) return 'Email address is required.';
  if (!EMAIL_REGEX.test(trimmed)) return 'Enter a valid email address.';
  if (trimmed.length > 254) return 'Email must be 254 characters or fewer.';
  return '';
}

export function validateName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'Full name cannot be blank.';
  if (trimmed.length > 80) return 'Name must be 80 characters or fewer.';
  return '';
}

export function validateSignupPassword(password) {
  if (!password) return 'Password is required.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (getUtf8ByteLength(password) > MAX_BCRYPT_BYTES) {
    return `Password must not exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes.`;
  }
  return '';
}

export function validateLoginPassword(password) {
  if (!password) return 'Password is required.';
  if (getUtf8ByteLength(password) > MAX_BCRYPT_BYTES) {
    return `Password must not exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes.`;
  }
  return '';
}

export function validateConfirmPassword(password, confirmPassword) {
  if (!confirmPassword) return 'Please confirm your password.';
  if (password !== confirmPassword) return 'Passwords do not match.';
  return '';
}

export function getPasswordChecks(password) {
  const value = password ?? '';
  const bytes = getUtf8ByteLength(value);
  return {
    minLength: value.length >= MIN_PASSWORD_LENGTH,
    withinByteLimit: value.length > 0 && bytes <= MAX_BCRYPT_BYTES,
    hasVariety: /[A-Za-z]/.test(value) && /\d/.test(value),
  };
}
