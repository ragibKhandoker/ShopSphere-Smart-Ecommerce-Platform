import type { CookieOptions } from 'express';
import { API_BASE, API_PREFIX } from './apiVersion.ts';

// Settings for sign-in sessions: short-lived JWT access tokens plus rotating refresh tokens
// kept in an httpOnly cookie. Read from the environment on every call, so a value changed in
// .env (or by a test) needs no other wiring.

export const REFRESH_COOKIE = 'ss_refresh';
// The cookie goes only to the auth endpoints (/api/v1/auth), never to the rest of the API.
export const REFRESH_COOKIE_PATH = `${API_PREFIX}/auth`;
// Where the sign-in cookies were kept before API versioning. Only read to move them (middleware/apiVersionMiddleware.ts).
export const LEGACY_AUTH_COOKIE_PATH = `${API_BASE}/auth`;

const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "15m", "7d", "3600" (seconds) or "500ms" -> milliseconds. Falls back when unset or malformed. */
export const parseDuration = (value: string | undefined, fallbackMs: number, { allowZero = false } = {}) => {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec((value ?? '').trim());
  if (!match) return fallbackMs;
  const ms = Number(match[1]) * UNIT_MS[(match[2] ?? 's').toLowerCase()];
  return ms > 0 || (allowZero && ms === 0) ? ms : fallbackMs;
};

type SameSite = 'strict' | 'lax' | 'none';
const SAME_SITE: readonly SameSite[] = ['strict', 'lax', 'none'];

export const isProduction = () => process.env.NODE_ENV === 'production';

/** JWT_ACCESS_SECRET, or the older JWT_SECRET so existing deployments keep working. */
export const accessTokenSecret = () => {
  const secret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set. Add it to backend/.env (see .env.example).');
  return secret;
};

export const authConfig = () => {
  const sameSiteEnv = (process.env.COOKIE_SAME_SITE ?? '').trim().toLowerCase() as SameSite;
  const sameSite: SameSite = SAME_SITE.includes(sameSiteEnv) ? sameSiteEnv : 'lax';
  // Browsers drop SameSite=None cookies that aren't Secure, so None always means Secure.
  const secure = sameSite === 'none' || (process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProduction());

  return {
    accessTtlMs: parseDuration(process.env.JWT_ACCESS_EXPIRES_IN, 15 * 60_000),
    refreshTtlMs: parseDuration(process.env.REFRESH_TOKEN_EXPIRES_IN, 7 * 86_400_000),
    // Hard limit for one sign-in, however often its refresh token is renewed.
    sessionMaxAgeMs: parseDuration(process.env.SESSION_MAX_AGE, 30 * 86_400_000),
    // A token rotated this recently may be presented again without counting as theft: two tabs
    // (or two requests) that refreshed with the same cookie at the same moment.
    // 0 turns the grace off (every second use is treated as theft).
    reuseGraceMs: parseDuration(process.env.REFRESH_REUSE_GRACE_SECONDS, 10_000, { allowZero: true }),
    cookie: { httpOnly: true, secure, sameSite, path: REFRESH_COOKIE_PATH } satisfies CookieOptions,
  };
};
