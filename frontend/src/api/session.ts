// Renewing the access token with the refresh-token cookie (POST /api/v1/auth/refresh).
//
// - One refresh at a time: every caller that needs a new token while a refresh is running
//   waits for that same refresh (no stampede when several requests expire together).
// - One refresh across tabs too (Web Locks API, where available): each tab rotates the cookie in
//   turn instead of several tabs presenting the same token at once.
// - When the session is over (refresh refused) every listener is told once, so the app can
//   sign out and send the user to the login page.
// - A browser signed in before the API had versions keeps its cookie under /api/auth, which /api/v1/auth never
//   receives. When v1 finds no cookie but this browser was signed in, the old path is tried once: it renews the
//   session and moves the cookies to /api/v1/auth (docs/API_VERSIONING.md).

import type { ApiError, ApiErrorCode, RefreshResponse } from '@shopsphere/shared';
import { API_BASE_URL, LEGACY_API_BASE_URL } from '../config/api.ts';
import { accessToken, sessionHint } from '../utils/accessToken.ts';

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

type RefreshReply = Partial<RefreshResponse> & Pick<Partial<ApiError>, 'code'>;

const postRefresh = async (base: string): Promise<{ res: Response; body: RefreshReply }> => {
  let res: Response;
  try {
    res = await fetch(`${base}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { ...CSRF_HEADER } });
  } catch {
    throw new RefreshUnavailableError('Can’t reach the server.');
  }
  return { res, body: (await res.json().catch(() => ({}))) as RefreshReply };
};

/** The old path has been tried on this page (see the top of this file). */
let legacyTried = false;

const doRefresh = async (): Promise<string | null> => {
  let { res, body } = await postRefresh(API_BASE_URL);
  if (res.status === 401 && body.code === 'REFRESH_TOKEN_MISSING' && !legacyTried && sessionHint.has()) {
    legacyTried = true;
    ({ res, body } = await postRefresh(LEGACY_API_BASE_URL));
    // The old paths are turned off on the server: the v1 answer stands.
    if (res.status === 404) {
      endSession('expired');
      return null;
    }
  }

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
