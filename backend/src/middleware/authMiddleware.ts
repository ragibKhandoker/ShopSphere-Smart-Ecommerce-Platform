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

// Requires a valid "Authorization: Bearer <access token>" header whose session is still live.
// On success sets req.user = { id, role, sessionId }.
export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return fail(res, 401, 'NO_TOKEN', 'Not authorized: no token provided');
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    return (err as Error).name === 'TokenExpiredError'
      ? fail(res, 401, 'TOKEN_EXPIRED', 'Your session has expired. Please sign in again')
      : fail(res, 401, 'TOKEN_INVALID', 'Not authorized: invalid token');
  }

  // The account may have been deleted or deactivated, or the session signed out, after the
  // token was issued.
  const [user, sessionActive] = await Promise.all([
    User.findById(payload.sub).select('_id role isActive').lean(),
    isSessionActive(payload.sid),
  ]);
  if (!user) return fail(res, 401, 'USER_NOT_FOUND', 'Not authorized: user no longer exists');
  if (user.isActive === false) return fail(res, 401, 'ACCOUNT_DISABLED', 'This account has been deactivated');
  if (!sessionActive) return fail(res, 401, 'SESSION_REVOKED', 'You have been signed out. Please sign in again');

  (req as AuthedRequest).user = { id: user._id.toString(), role: user.role as UserRole, sessionId: payload.sid };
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
