import type { UserRole } from '@shopsphere/shared';
import type { NextFunction, Request, Response } from 'express';
import User from '../models/User.js';
import { isSessionActive } from '../services/sessionService.ts';
import { verifyAccessToken } from '../utils/accessToken.ts';
import { fail } from '../utils/apiResponse.ts';

/** Who is making the request: req.user after authMiddleware. */
export interface AuthUser {
  id: string;
  role: UserRole;
  sessionId: string;
}

type AuthedRequest = Request & { user?: AuthUser };

// Every 401 carries a machine-readable `code`. The frontend renews the access token on
// TOKEN_EXPIRED / TOKEN_INVALID / NO_TOKEN and signs out on the others.

export type AuthFailureCode =
  | 'NO_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_INVALID'
  | 'USER_NOT_FOUND'
  | 'ACCOUNT_DISABLED'
  | 'SESSION_REVOKED'
  | 'ACCOUNT_PENDING_DELETION';

export type AuthResult =
  | { ok: true; user: AuthUser; expiresAt: number }
  | { ok: false; code: AuthFailureCode; message: string };

/**
 * Checks an access token the same way for HTTP requests and Socket.IO handshakes: signature, expiry, and
 * that the account and its session still exist. `expiresAt` is when the token stops working (ms).
 */
export const authenticateAccessToken = async (token: string | undefined): Promise<AuthResult> => {
  if (!token) return { ok: false, code: 'NO_TOKEN', message: 'Not authorized: no token provided' };

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    return (err as Error).name === 'TokenExpiredError'
      ? { ok: false, code: 'TOKEN_EXPIRED', message: 'Your session has expired. Please sign in again' }
      : { ok: false, code: 'TOKEN_INVALID', message: 'Not authorized: invalid token' };
  }

  // The account may have been deleted or deactivated, or the session signed out, after the
  // token was issued.
  const [user, sessionActive] = await Promise.all([
    User.findById(payload.sub).select('_id role isActive deletionScheduledAt deletedAt').lean(),
    isSessionActive(payload.sid),
  ]);
  if (!user || user.deletedAt) return { ok: false, code: 'USER_NOT_FOUND', message: 'Not authorized: user no longer exists' };
  if (user.isActive === false) return { ok: false, code: 'ACCOUNT_DISABLED', message: 'This account has been blocked' };
  // Closed, waiting for deletion (services/accountClosure.ts): its sessions were ended, this is in case one slipped through.
  if (user.deletionScheduledAt) return { ok: false, code: 'ACCOUNT_PENDING_DELETION', message: 'This account is scheduled for deletion' };
  if (!sessionActive) return { ok: false, code: 'SESSION_REVOKED', message: 'You have been signed out. Please sign in again' };

  return {
    ok: true,
    user: { id: user._id.toString(), role: user.role as UserRole, sessionId: payload.sid },
    expiresAt: payload.exp * 1000,
  };
};

// Requires a valid "Authorization: Bearer <access token>" header whose session is still live.
// On success sets req.user = { id, role, sessionId }.
export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  const result = await authenticateAccessToken(scheme === 'Bearer' ? token : undefined);
  if (!result.ok) return fail(res, 401, result.code, result.message);

  (req as AuthedRequest).user = result.user;
  next();
};

// Use after authMiddleware to restrict a route to certain roles, e.g. authorize('admin').
export const authorize =
  (...roles: UserRole[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    const { user } = req as AuthedRequest;
    if (!user || !roles.includes(user.role)) {
      return fail(res, 403, 'FORBIDDEN', 'Forbidden: you do not have access to this resource');
    }
    next();
  };
