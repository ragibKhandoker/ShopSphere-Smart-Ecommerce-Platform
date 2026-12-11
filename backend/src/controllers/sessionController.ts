import type { Request, Response } from 'express';
import User from '../models/User.js';
import {
  clientInfo,
  listSessions,
  revokeAllSessions,
  revokeFamily,
  revokeSessionByToken,
  rotateRefreshToken,
  startSession,
} from '../services/sessionService.ts';
import { signAccessToken } from '../utils/accessToken.ts';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from '../utils/refreshCookie.ts';
import { userResponse } from './authController.js';

// Session endpoints:
//   POST   /api/auth/refresh        cookie -> new access token + rotated refresh cookie
//   POST   /api/auth/logout         cookie -> that session revoked, cookie cleared
//   POST   /api/auth/logout-all     (signed in) every session of the user revoked
//   GET    /api/auth/sessions       (signed in) where the user is signed in
//   DELETE /api/auth/sessions/:id   (signed in) sign one of them out

type AuthedRequest = Request & { user: { id: string; role: string; sessionId: string } };

interface SessionUser {
  _id: { toString(): string };
  role?: unknown;
}

/**
 * Starts a session after a successful sign-in (password, Google or a verified sign-up):
 * sets the refresh-token cookie and returns the access token for the JSON body.
 */
export const openSession = async (req: Request, res: Response, user: SessionUser, { persistent = true } = {}) => {
  const issued = await startSession(user._id.toString(), persistent, clientInfo(req));
  setRefreshCookie(res, issued.token, issued);
  return signAccessToken(user, issued.sessionId);
};

/** The JSON reply for every successful sign-in. The refresh token is never in it. */
export const signedInBody = (message: string, accessToken: string, user: Parameters<typeof userResponse>[0], extra: Record<string, unknown> = {}) => ({
  success: true,
  message,
  ...extra,
  data: { accessToken, user: userResponse(user), ...extra },
});

const sessionEnded = (res: Response, code: string, message = 'Your session has ended. Please sign in again.') => {
  clearRefreshCookie(res);
  return res.status(401).json({ success: false, code, message });
};

const REFRESH_FAILURES = {
  invalid: 'REFRESH_TOKEN_INVALID',
  expired: 'REFRESH_TOKEN_EXPIRED',
  revoked: 'SESSION_REVOKED',
  reused: 'REFRESH_TOKEN_REUSED',
} as const;

// POST /api/auth/refresh   (cookie: ss_refresh; header: X-Requested-With)
export const refresh = async (req: Request, res: Response) => {
  const raw = readRefreshCookie(req);
  if (!raw) return sessionEnded(res, 'REFRESH_TOKEN_MISSING', 'You are not signed in.');

  const result = await rotateRefreshToken(raw, clientInfo(req));
  if (!result.ok) {
    if (result.reason === 'reused') {
      // Never log the token itself.
      console.warn(`[auth] Refresh token reuse detected for user ${result.userId}: that session was revoked.`);
    }
    return sessionEnded(res, REFRESH_FAILURES[result.reason]);
  }

  const user = await User.findById(result.userId).select('_id role isActive').lean();
  if (!user || user.isActive === false) {
    await revokeFamily(result.sessionId, 'account_disabled');
    return sessionEnded(res, 'ACCOUNT_DISABLED', 'This account is no longer active.');
  }

  // next = null: a parallel request with the same cookie just rotated it (see rotateRefreshToken).
  if (result.next) setRefreshCookie(res, result.next.token, result.next);

  res.json({
    success: true,
    message: 'Access token refreshed',
    data: { accessToken: signAccessToken(user, result.sessionId) },
  });
};

// POST /api/auth/logout   (cookie; works with an expired access token, or none)
export const logout = async (req: Request, res: Response) => {
  const raw = readRefreshCookie(req);
  if (raw) await revokeSessionByToken(raw, 'logout');
  clearRefreshCookie(res);
  res.json({ success: true, message: 'Signed out' });
};

// POST /api/auth/logout-all   (protected)
export const logoutAll = async (req: Request, res: Response) => {
  const count = await revokeAllSessions((req as AuthedRequest).user.id, 'logout_all');
  clearRefreshCookie(res);
  res.json({ success: true, message: 'Signed out on all devices', data: { sessionsRevoked: count } });
};

// GET /api/auth/sessions   (protected)
export const getSessions = async (req: Request, res: Response) => {
  const { id, sessionId } = (req as AuthedRequest).user;
  res.json({ success: true, data: { sessions: await listSessions(id, sessionId) } });
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// DELETE /api/auth/sessions/:id   (protected; only the user's own sessions)
export const revokeSession = async (req: Request, res: Response) => {
  const { id: userId, sessionId } = (req as AuthedRequest).user;
  const id = String(req.params.id ?? '');
  const notFound = () => res.status(404).json({ success: false, message: 'Session not found' });
  if (!UUID_RE.test(id)) return notFound();

  if (!(await revokeFamily(id, 'session_revoked', userId))) return notFound();
  const current = id === sessionId;
  if (current) clearRefreshCookie(res);
  res.json({ success: true, message: current ? 'Signed out' : 'Device signed out', data: { current } });
};
