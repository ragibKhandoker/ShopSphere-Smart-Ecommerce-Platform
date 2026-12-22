import type { ApiErrorCode, ApiMessage, LoginResponse, LogoutAllResponse, RefreshResponse, RevokeOtherSessionsResponse, RevokeSessionResponse, SessionsResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import type { AccountUser } from '../services/accountNotifications.ts';
import { audit, checkUnusualIps } from '../services/auditLog.ts';
import { deviceTtlMs, recognizeDevice, reportNewDevice, touchDevice } from '../services/deviceService.ts';
import {
  clientInfo,
  endReplacedSessions,
  listSessions,
  revokeAllSessions,
  revokeFamily,
  revokeSessionByToken,
  rotateRefreshToken,
  setSessionDevice,
  startSession,
  type ClientInfo,
} from '../services/sessionService.ts';
import { signAccessToken } from '../utils/accessToken.ts';
import { readDeviceTokens, setDeviceCookie } from '../utils/deviceCookie.ts';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from '../utils/refreshCookie.ts';
import { fail, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import { sessionRequest } from '../validators/authValidator.ts';
import { userResponse, type SavedUser } from './authController.ts';

// Session endpoints:
//   POST   /api/v1/auth/refresh        cookie -> new access token + rotated refresh cookie
//   POST   /api/v1/auth/logout         cookie -> that session revoked, cookie cleared
//   POST   /api/v1/auth/logout-all     (signed in) every session of the user revoked
//   GET    /api/v1/auth/sessions       (signed in) where the user is signed in
//   DELETE /api/v1/auth/sessions/:id   (signed in) sign one of them out
//   POST   /api/v1/auth/sessions/revoke-others   (signed in) sign out everywhere else

type AuthedRequest = Request & { user: { id: string; role: string; sessionId: string } };

interface SessionUser extends AccountUser {
  _id: { toString(): string };
}

/**
 * Finds out which device this is, and gives the browser what it needs to be recognised next time.
 * null when that went wrong: never a reason to refuse a sign-in.
 */
const identifyDevice = async (req: Request, res: Response, userId: string, client: ClientInfo) => {
  try {
    const found = await recognizeDevice(userId, readDeviceTokens(req), client);
    setDeviceCookie(res, found.tokens, deviceTtlMs());
    return found;
  } catch (err) {
    console.error('[devices] Device not identified:', (err as Error).message);
    return null;
  }
};

/**
 * Starts a session after a successful sign-in (password, Google or a verified sign-up, and the emailed
 * code if the account uses two-step sign-in): sets the refresh-token cookie and returns the access token
 * for the JSON body. The owner is told when the device is new, except while the account is being created.
 */
/** How the person proved who they are, for the audit log. */
export type SignInMethod = 'password' | 'google' | 'two_factor' | 'sign_up';

const METHOD_TEXT: Record<SignInMethod, string> = {
  password: 'with a password',
  google: 'with Google',
  two_factor: 'with a password and an emailed code',
  sign_up: 'after verifying a new account',
};

export const openSession = async (
  req: Request,
  res: Response,
  user: SessionUser,
  { persistent = true, newAccount = false, method = 'password' as SignInMethod } = {},
) => {
  const client = clientInfo(req);
  const device = await identifyDevice(req, res, user._id.toString(), client);
  const issued = await startSession(user._id.toString(), persistent, client, device?.deviceId);
  // For admins' user list. Not awaited: a failure here must not fail the sign-in.
  User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }).catch((err: Error) => console.error('[auth] Last sign-in not saved:', err.message));
  setRefreshCookie(res, issued.token, issued);
  if (device && !device.isNew) {
    await endReplacedSessions(user._id.toString(), device.deviceId, issued.sessionId).catch((err: Error) =>
      console.error('[auth] Replaced sessions not ended:', err.message),
    );
  }
  // Not awaited: neither the email nor the location lookup may delay the sign-in. It never throws.
  if (device?.isNew && !newAccount) void reportNewDevice(user, device.deviceId, client);
  // The audit log: neither may delay the sign-in either. Both never throw.
  const actor = { _id: user._id, name: user.name as string, email: user.email as string };
  audit(req, {
    action: 'auth.login',
    category: 'authentication',
    description: `Signed in ${METHOD_TEXT[method]}`,
    actor,
    resourceType: 'session',
    resourceId: issued.sessionId,
    metadata: { method, persistent, newDevice: Boolean(device?.isNew) },
  });
  if (device?.isNew && !newAccount) {
    audit(req, {
      action: 'security.new_device_login',
      category: 'security',
      status: 'WARNING',
      description: 'Signed in from a device not seen before on this account',
      actor,
      resourceType: 'device',
      resourceId: device.deviceId,
      metadata: { method },
    });
  }
  void checkUnusualIps(req, actor);
  return signAccessToken(user, issued.sessionId);
};

/** The JSON reply for every successful sign-in. The refresh token is never in it. */
export const signedInBody = <Extra extends object = object>(message: string, accessToken: string, user: SavedUser, extra?: Extra) => {
  const data: BeforeJson<LoginResponse['data']> = { accessToken, user: userResponse(user) };
  return { success: true as const, message, ...(extra as Extra), data: { ...data, ...(extra as Extra) } };
};

const sessionEnded = (res: Response, code: ApiErrorCode, message = 'Your session has ended. Please sign in again.') => {
  clearRefreshCookie(res);
  return fail(res, 401, code, message);
};

const REFRESH_FAILURES = {
  invalid: 'REFRESH_TOKEN_INVALID',
  expired: 'REFRESH_TOKEN_EXPIRED',
  revoked: 'SESSION_REVOKED',
  reused: 'REFRESH_TOKEN_REUSED',
} as const;

/** Keeps the devices list up to date. A problem here must not end the session. */
const noteActivity = async (req: Request, res: Response, userId: string, sessionId: string, deviceId: string | null) => {
  try {
    if (deviceId) return await touchDevice(deviceId, clientInfo(req));
    // Signed in before devices were tracked: it joins the list now. Not a new sign-in, so no alert.
    const device = await identifyDevice(req, res, userId, clientInfo(req));
    if (device) await setSessionDevice(sessionId, device.deviceId);
  } catch (err) {
    console.error('[devices] Activity not saved:', (err as Error).message);
  }
};

// POST /api/v1/auth/refresh   (cookie: ss_refresh; header: X-Requested-With)
export const refresh = async (req: Request, res: Reply<RefreshResponse>) => {
  const raw = readRefreshCookie(req);
  if (!raw) return sessionEnded(res, 'REFRESH_TOKEN_MISSING', 'You are not signed in.');

  const result = await rotateRefreshToken(raw, clientInfo(req));
  if (!result.ok) {
    if (result.reason === 'reused') {
      // Never log the token itself.
      console.warn(`[auth] Refresh token reuse detected for user ${result.userId}: that session was revoked.`);
      audit(req, {
        action: 'security.refresh_token_reused',
        category: 'security',
        status: 'WARNING',
        description: 'A refresh token was used again after it had been replaced: that session was ended',
        actor: result.userId ? { id: result.userId } : null,
        resourceType: 'session',
      });
    }
    return sessionEnded(res, REFRESH_FAILURES[result.reason]);
  }

  const user = await User.findById(result.userId).select('_id role isActive deletionScheduledAt deletedAt').lean();
  if (!user || user.isActive === false || user.deletionScheduledAt || user.deletedAt) {
    await revokeFamily(result.sessionId, user?.deletionScheduledAt || user?.deletedAt ? 'account_closed' : 'account_disabled');
    return sessionEnded(res, 'ACCOUNT_DISABLED', 'This account is no longer active.');
  }

  // next = null: a parallel request with the same cookie just rotated it (see rotateRefreshToken).
  if (result.next) {
    setRefreshCookie(res, result.next.token, result.next);
    await noteActivity(req, res, result.userId, result.sessionId, result.deviceId);
  }

  res.json({
    success: true,
    message: 'Access token refreshed',
    data: { accessToken: signAccessToken(user, result.sessionId) },
  });
};

// POST /api/v1/auth/logout   (cookie; works with an expired access token, or none)
export const logout = async (req: Request, res: Reply<ApiMessage>) => {
  const raw = readRefreshCookie(req);
  const ended = raw ? await revokeSessionByToken(raw, 'logout') : null;
  // Only when there was a session to end: whose it was comes from the stored token, not from the request.
  if (ended) {
    audit(req, { action: 'auth.logout', category: 'authentication', description: 'Signed out', actor: { id: ended.userId }, resourceType: 'session', resourceId: ended.sessionId });
  }
  clearRefreshCookie(res);
  res.json({ success: true, message: 'Signed out' });
};

// POST /api/v1/auth/logout-all   (protected)
export const logoutAll = async (req: Request, res: Reply<LogoutAllResponse>) => {
  const count = await revokeAllSessions((req as AuthedRequest).user.id, 'logout_all');
  audit(req, { action: 'auth.logout_all', category: 'authentication', description: `Signed out on all devices (${count} ${count === 1 ? 'session' : 'sessions'})`, resourceType: 'user', resourceId: (req as AuthedRequest).user.id, metadata: { sessionsEnded: count } });
  clearRefreshCookie(res);
  res.json({ success: true, message: 'Signed out on all devices', data: { sessionsRevoked: count } });
};

// GET /api/v1/auth/sessions   (protected)
export const getSessions = async (req: Request, res: Reply<SessionsResponse>) => {
  const { id, sessionId } = (req as AuthedRequest).user;
  res.json({ success: true, data: { sessions: await listSessions(id, sessionId) } });
};

// POST /api/v1/auth/sessions/revoke-others   (protected)
// The session to keep is the access token's own, never one named by the request.
export const revokeOtherSessions = async (req: Request, res: Reply<RevokeOtherSessionsResponse>) => {
  const { id, sessionId } = (req as AuthedRequest).user;
  const count = await revokeAllSessions(id, 'session_revoked', sessionId);
  if (count) audit(req, { action: 'auth.session_revoked', category: 'authentication', description: `Signed out on ${count} other ${count === 1 ? 'device' : 'devices'}`, resourceType: 'user', resourceId: id, metadata: { sessionsEnded: count } });
  const message = count ? `Signed out on ${count} other ${count === 1 ? 'device' : 'devices'}` : 'You’re not signed in anywhere else';
  res.json({ success: true, message, data: { sessionsRevoked: count } });
};

// DELETE /api/v1/auth/sessions/:id   (protected; only the user's own sessions)
export const revokeSession = async (req: Request, res: Reply<RevokeSessionResponse>) => {
  const { id: userId, sessionId } = (req as AuthedRequest).user;
  const { id } = validated(req, sessionRequest).params;
  if (!(await revokeFamily(id, 'session_revoked', userId))) return fail(res, 404, 'NOT_FOUND', 'Session not found');
  const current = id === sessionId;
  audit(req, { action: current ? 'auth.logout' : 'auth.session_revoked', category: 'authentication', description: current ? 'Signed out' : 'Signed out another device', resourceType: 'session', resourceId: id });
  if (current) clearRefreshCookie(res);
  res.json({ success: true, message: current ? 'Signed out' : 'Device signed out', data: { current } });
};
