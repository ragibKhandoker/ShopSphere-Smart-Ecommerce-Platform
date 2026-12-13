import type { Request, Response } from 'express';
import { authConfig } from '../config/authConfig.ts';

// The cookie that makes a browser recognisable. It opens nothing: the password is always needed as well.
// httpOnly, and with the same Secure, SameSite and path as the refresh cookie.
//
// Each account has its own token, so revoking a shared computer for one person changes nothing for the
// others. The cookie holds the tokens of the last few accounts: "token.token".

export const DEVICE_COOKIE = 'ss_device';
const MAX_ACCOUNTS = 5;
// 32 random bytes in base64url.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** The tokens this browser presents. Malformed ones are ignored. */
export const readDeviceTokens = (req: Request): string[] => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== DEVICE_COOKIE) continue;
    return part
      .slice(eq + 1)
      .trim()
      .split('.', MAX_ACCOUNTS)
      .filter((t) => TOKEN_RE.test(t));
  }
  return [];
};

/** Kept after signing out, and also without "Keep me signed in": the next sign-in should be recognised. */
export const setDeviceCookie = (res: Response, tokens: string[], maxAge: number) => {
  // The newest is last: the oldest make room.
  res.cookie(DEVICE_COOKIE, tokens.slice(-MAX_ACCOUNTS).join('.'), { ...authConfig().cookie, maxAge });
};
