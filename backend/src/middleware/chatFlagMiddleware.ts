import type { ChatAccessLevel } from '@shopsphere/shared';
import type { NextFunction, Request, Response } from 'express';
import { requestClient } from '../services/auditLog.ts';
import { chatAccessLevel, type Viewer } from '../services/chatFlags/access.ts';
import { recordRefusal, type AccessActor } from '../services/chatFlags/accessLog.ts';
import { fail } from '../utils/apiResponse.ts';
import type { AuthUser } from './authMiddleware.ts';

// Who gets to the flagged chats at all (docs/FLAGGED_CHATS.md), after authMiddleware. The level is read from the
// database for every request, so taking it away works at once. Whether this admin may do that with this flag is
// checked by the services. Everybody who is turned away is in the access log.

const viewers = new WeakMap<Request, Viewer>();

/** The admin a request comes from, after requireChatAccess. */
export const chatViewer = (req: Request): Viewer => {
  const viewer = viewers.get(req);
  if (!viewer) throw new Error('requireChatAccess is missing on this route');
  return viewer;
};

/** The route without the ids in it: the flag has its own field in the log. */
const actionOf = (req: Request) => `${req.method} ${req.baseUrl.replace(/^\/api\/v\d+/, '')}${typeof req.route?.path === 'string' && req.route.path !== '/' ? req.route.path : ''}`;

/** Without levels: any of them. Carries its roles for the endpoint list, like authorize(). */
export const requireChatAccess = (...levels: ChatAccessLevel[]) => {
  const check = async (req: Request, res: Response, next: NextFunction) => {
    const { user } = req as Request & { user: AuthUser };
    const isAdmin = user.role === 'admin';
    const { level, name } = isAdmin ? await chatAccessLevel(user.id) : { level: null, name: '' };
    // A customer's name has no business in here: their id is enough.
    const actor: AccessActor = { id: user.id, name, role: level ? `admin:${level}` : user.role, relatedAction: actionOf(req), ...requestClient(req) };
    if (!level || (levels.length && !levels.includes(level))) {
      await recordRefusal(actor, { action: 'access_attempt', result: 'denied', reason: !isAdmin ? 'Not an admin account' : level ? 'Not allowed for this access level' : 'Admin without access to flagged chats' });
      return fail(res, 403, 'FORBIDDEN', 'Forbidden: you do not have access to flagged conversations');
    }
    viewers.set(req, { ...actor, id: user.id, level });
    next();
  };
  return Object.assign(check, { roles: ['admin'] as const });
};
