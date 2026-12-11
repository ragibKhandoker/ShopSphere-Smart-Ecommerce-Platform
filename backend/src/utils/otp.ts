import crypto from 'node:crypto';

// Email verification codes (OTP) for sign-up.
// The code itself is only ever in the email: the database keeps an HMAC of it, bound to the
// pending registration's id, so a leaked database row can't be turned back into a code.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Read on each call so tests and .env changes apply without code changes. */
export const otpConfig = () => ({
  codeLength: 6,
  expiryMs: intFromEnv('OTP_EXPIRY_MINUTES', 5, 1, 30) * 60_000,
  resendCooldownMs: intFromEnv('OTP_RESEND_COOLDOWN_SECONDS', 60, 10, 600) * 1000,
  maxAttempts: intFromEnv('OTP_MAX_ATTEMPTS', 5, 1, 10),
  // Codes one email address may receive per hour (sign-up + resends together).
  maxSendsPerHour: intFromEnv('OTP_MAX_SENDS_PER_HOUR', 5, 1, 20),
  // A pending registration is deleted (TTL index) this long after its last code was sent.
  pendingTtlMs: 30 * 60_000,
});

const secret = () => {
  const value = process.env.OTP_SECRET || process.env.JWT_SECRET;
  if (!value) throw new Error('OTP_SECRET (or JWT_SECRET) is not set. Add it to backend/.env.');
  return value;
};

/** Uniformly random 6-digit code from the OS's CSPRNG (leading zeros allowed). */
export const generateOtp = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');

/** HMAC-SHA256 of the code, tied to one pending registration so hashes can't be reused across rows. */
export const hashOtp = (pendingId: string, otp: string) =>
  crypto.createHmac('sha256', secret()).update(`${pendingId}:${otp}`).digest('hex');

/** Constant-time comparison of two hex digests. */
export const safeEqualHex = (a: string, b: string) => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

/**
 * The verification "ticket": a random secret handed only to the browser that submitted the
 * sign-up form. Verify and resend need it along with the email, so someone who merely knows
 * the email address can't resubmit the form and hijack another person's pending sign-up.
 */
export const generateTicket = () => crypto.randomBytes(32).toString('base64url');
export const hashTicket = (ticket: string) => crypto.createHash('sha256').update(ticket).digest('hex');
