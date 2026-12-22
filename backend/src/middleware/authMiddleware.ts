import type { UserRole } from '@shopsphere/shared';
import type { NextFunction, Request, Response } from 'express';
import User from '../models/User.js';
import { audit } from '../services/auditLog.ts';
import { setMonitoredUser } from '../services/monitoring.ts';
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

/** The path without its query string or ids: "/api/v1/orders/:id". Enough to see what was tried. */
const routeOf = (req: Request) =>
  (req.originalUrl || req.url).split('?')[0].replace(/[0-9a-f]{24}/gi, ':id').slice(0, 120);

/**
 * Refused tokens go in the audit log as security events. Expired tokens don't: every tab renews one
 * after 15 minutes. Several of the same kind from one IP address within a minute count as one record,
 * so a script can't fill the log.
 */
const noteRefusal = (req: Request, code: AuthFailureCode) => {
  if (code === 'TOKEN_EXPIRED') return;
  const path = routeOf(req);
  const invalid = code === 'TOKEN_INVALID';
  // No token on a signed-in page is the usual "signed out in another tab", worth one low record.
  audit(
    req,
    {
      action: invalid ? 'security.token_invalid' : 'security.unauthorized',
      category: 'security',
      status: invalid ? 'WARNING' : 'FAILED',
      severity: invalid ? 'medium' : 'low',
      description: invalid ? 'Request refused: the access token was forged or damaged' : `Request refused: ${code.toLowerCase().replace(/_/g, ' ')}`,
      resourceType: 'api',
      resourceId: null,
      metadata: { reason: code, method: req.method, path },
    },
    { throttleKey: `${req.ip}|${code}|${path}`, throttleMs: 60_000 },
  );
};

// Requires a valid "Authorization: Bearer <access token>" header whose session is still live.
// On success sets req.user = { id, role, sessionId }.
export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  const result = await authenticateAccessToken(scheme === 'Bearer' ? token : undefined);
  if (!result.ok) {
    noteRefusal(req, result.code);
    return fail(res, 401, result.code, result.message);
  }

  (req as AuthedRequest).user = result.user;
  // Error reports name the account by id and role only (docs/MONITORING.md).
  setMonitoredUser(result.user);
  next();
};

/**
 * For pages anyone can open that are different for a signed-in account (the homepage's For You shelf): a
 * valid token sets req.user as authMiddleware does; no token, or one that is not valid, leaves the request a
 * guest's. An expired one is refused with 401 TOKEN_EXPIRED, so the app renews it and asks again instead of
 * silently showing a guest's page.
 */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) return next();
  const result = await authenticateAccessToken(token);
  if (result.ok) {
    (req as AuthedRequest).user = result.user;
    setMonitoredUser(result.user);
  } else if (result.code === 'TOKEN_EXPIRED') return fail(res, 401, result.code, result.message);
  next();
};

// Use after authMiddleware to restrict a route to certain roles, e.g. authorize('admin'). The check carries its
// `roles`, so the endpoint list (scripts/apiRoutes.ts, docs/API_ENDPOINTS.md) can say who may call each route.
export const authorize = (...roles: UserRole[]) =>
  Object.assign(roleCheck(roles), { roles });

const roleCheck =
  (roles: UserRole[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    const { user } = req as AuthedRequest;
    if (!user || !roles.includes(user.role)) {
      // Who it was comes from the access token (authMiddleware), never from the request.
      const path = routeOf(req);
      audit(
        req,
        {
          action: 'security.permission_denied',
          category: 'security',
          status: 'FAILED',
          description: `Tried to open a page for ${roles.join(' or ')} accounts only`,
          resourceType: 'api',
          metadata: { method: req.method, path, role: user?.role ?? 'none', required: roles.join(',') },
        },
        { throttleKey: `${user?.id ?? req.ip}|${path}`, throttleMs: 60_000 },
      );
      return fail(res, 403, 'FORBIDDEN', 'Forbidden: you do not have access to this resource');
    }
    next();
  };
