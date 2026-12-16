// Renewing the access token with the refresh-token cookie (POST /api/auth/refresh).
//
// - One refresh at a time: every caller that needs a new token while a refresh is running
//   waits for that same refresh (no stampede when several requests expire together).
// - One refresh across tabs too (Web Locks API, where available): each tab rotates the cookie in
//   turn instead of several tabs presenting the same token at once.
// - When the session is over (refresh refused) every listener is told once, so the app can
//   sign out and send the user to the login page.

import type { ApiError, ApiErrorCode, RefreshResponse } from '@shopsphere/shared';
import { accessToken, sessionHint } from '../utils/accessToken.ts';

export const API_BASE_URL = `${import.meta.env.VITE_API_URL || ''}/api`;

// The server requires this header on the cookie endpoints (CSRF protection).
export const CSRF_HEADER = { 'X-Requested-With': 'XMLHttpRequest' } as const;

/** expired: the session timed out or was never valid; revoked: signed out elsewhere / for safety. */
export type SessionEndReason = 'expired' | 'revoked';

const REVOKED_CODES: ApiErrorCode[] = ['SESSION_REVOKED', 'REFRESH_TOKEN_REUSED', 'ACCOUNT_DISABLED', 'USER_NOT_FOUND', 'ACCOUNT_PENDING_DELETION'];

type Listener = (reason: SessionEndReason) => void;
const listeners = new Set<Listener>();

export const onSessionEnded = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Forgets the sign-in on this device and tells the app why. */
export const endSession = (reason: SessionEndReason) => {
  accessToken.clear();
  sessionHint.clear();
  listeners.forEach((listener) => listener(reason));
};

export const sessionEndReason = (code?: ApiErrorCode): SessionEndReason =>
  code !== undefined && REVOKED_CODES.includes(code) ? 'revoked' : 'expired';

/** Thrown when the server can't be reached: the session may still be fine, so nothing is cleared. */
export class RefreshUnavailableError extends Error {}

const doRefresh = async (): Promise<string | null> => {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { ...CSRF_HEADER } });
  } catch {
    throw new RefreshUnavailableError('Can’t reach the server.');
  }
  const body = (await res.json().catch(() => ({}))) as Partial<RefreshResponse> & Pick<Partial<ApiError>, 'code'>;

  if (res.ok && body.data?.accessToken) {
    accessToken.set(body.data.accessToken);
    sessionHint.set();
    return body.data.accessToken;
  }
  if (res.status === 401) {
    endSession(sessionEndReason(body.code));
    return null;
  }
  // Rate limited, server error...: try again later, keep the session.
  throw new RefreshUnavailableError(`Refresh failed (${res.status})`);
};

const withTabLock = (fn: () => Promise<string | null>) =>
  typeof navigator !== 'undefined' && navigator.locks?.request
    ? (navigator.locks.request('ss-auth-refresh', fn) as Promise<string | null>)
    : fn();

let inflight: Promise<string | null> | null = null;

/**
 * A fresh access token, or null when the session is over (listeners have been told).
 * Throws RefreshUnavailableError when the server can't be reached.
 */
export const refreshAccessToken = () => {
  inflight ??= withTabLock(doRefresh).finally(() => {
    inflight = null;
  });
  return inflight;
};
