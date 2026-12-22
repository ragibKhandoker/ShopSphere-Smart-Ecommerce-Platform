import type { Request, Response } from 'express';
import { authConfig, REFRESH_COOKIE } from '../config/authConfig.ts';

// The refresh token travels only in this cookie: httpOnly (JavaScript can't read it), Secure in
// production, limited to /api/v1/auth (REFRESH_COOKIE_PATH), never in a JSON body.

// Refresh tokens are 48 random bytes in base64url (64 characters).
const TOKEN_RE = /^[A-Za-z0-9_-]{64}$/;

/** The refresh token from the request's cookies, or '' when absent or malformed. */
export const readRefreshCookie = (req: Request) => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== REFRESH_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return TOKEN_RE.test(value) ? value : '';
  }
  return '';
};

/**
 * persistent ("Keep me signed in"): the cookie lasts until the token expires. Otherwise it is a
 * browser-session cookie, gone when the browser closes.
 */
export const setRefreshCookie = (res: Response, token: string, { persistent, expiresAt }: { persistent: boolean; expiresAt: Date }) => {
  res.cookie(REFRESH_COOKIE, token, {
    ...authConfig().cookie,
    ...(persistent && { maxAge: Math.max(0, expiresAt.getTime() - Date.now()) }),
  });
};

export const clearRefreshCookie = (res: Response) => {
  // Same attributes as when it was set, or the browser keeps it.
  res.clearCookie(REFRESH_COOKIE, authConfig().cookie);
};
