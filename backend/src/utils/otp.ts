import crypto from 'node:crypto';

// Email verification codes (OTP) for sign-up.
// The code itself is only ever in the email: the database keeps an HMAC of it, bound to the
// pending registration's id, so a leaked database row can't be turned back into a code.

/** A whole number from .env within limits, or the fallback. */
export const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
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

/** The key for everything the server signs or hashes outside the JWTs. */
export const otpSecret = () => {
  const value = process.env.OTP_SECRET || process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
  if (!value) throw new Error('OTP_SECRET (or JWT_ACCESS_SECRET) is not set. Add it to backend/.env.');
  return value;
};

/** Uniformly random 6-digit code from the OS's CSPRNG (leading zeros allowed). */
export const generateOtp = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');

/** HMAC-SHA256 of the code, tied to one pending registration so hashes can't be reused across rows. */
export const hashOtp = (pendingId: string, otp: string) =>
  crypto.createHmac('sha256', otpSecret()).update(`${pendingId}:${otp}`).digest('hex');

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

/** Password reset (forgot password) codes: same limits as sign-up, a lifetime of their own. */
export const passwordResetConfig = () => ({
  ...otpConfig(),
  expiryMs: intFromEnv('RESET_OTP_EXPIRY_MINUTES', 5, 1, 30) * 60_000,
  // How long the reset token handed out after a correct code stays usable.
  tokenTtlMs: intFromEnv('RESET_TOKEN_EXPIRY_MINUTES', 10, 1, 60) * 60_000,
  // A reset request is deleted (TTL index) this long after its last code was sent.
  pendingTtlMs: 60 * 60_000,
});

/** Two-step sign-in codes: same limits as sign-up, and a cap per day. */
export const twoFactorConfig = () => ({
  ...otpConfig(),
  expiryMs: intFromEnv('TWO_FACTOR_OTP_EXPIRY_MINUTES', 5, 1, 30) * 60_000,
  maxSendsPerDay: intFromEnv('TWO_FACTOR_MAX_SENDS_PER_DAY', 20, 1, 100),
  // How long after the password a code can be asked for and entered.
  challengeTtlMs: 15 * 60_000,
});

const HOUR_MS = 60 * 60_000;

/** Send counters kept on a pending sign-up or reset request (per-email abuse limits). */
export interface SendCounters {
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
}

export type SendBlock = { wait: number; code: 'OTP_COOLDOWN' | 'OTP_LIMIT' };

/**
 * Whether another code may be emailed now: a cooldown between codes and a cap per hour.
 * Returns the new counters, or how long to wait.
 */
export const sendAllowance = (
  prev: SendCounters | null,
  now: Date,
  cfg: { resendCooldownMs: number; maxSendsPerHour: number },
): { counters: { sendCount: number; sendWindowStart: Date }; blocked?: undefined } | { blocked: SendBlock; counters?: undefined } => {
  if (prev) {
    const sinceLast = now.getTime() - prev.lastSentAt.getTime();
    if (sinceLast < cfg.resendCooldownMs) return { blocked: { wait: cfg.resendCooldownMs - sinceLast, code: 'OTP_COOLDOWN' } };
    const windowAge = now.getTime() - prev.sendWindowStart.getTime();
    if (windowAge < HOUR_MS) {
      if (prev.sendCount >= cfg.maxSendsPerHour) return { blocked: { wait: HOUR_MS - windowAge, code: 'OTP_LIMIT' } };
      return { counters: { sendCount: prev.sendCount + 1, sendWindowStart: prev.sendWindowStart } };
    }
  }
  return { counters: { sendCount: 1, sendWindowStart: now } };
};

export const waitMessage = ({ code, wait }: SendBlock) =>
  code === 'OTP_COOLDOWN'
    ? `A code was just sent. You can request a new one in ${Math.ceil(wait / 1000)} seconds.`
    : `Too many codes requested for this email. Please try again in ${
        wait > 90 * 60_000 ? `${Math.ceil(wait / HOUR_MS)} hours` : `${Math.ceil(wait / 60_000)} minutes`
      }.`;
