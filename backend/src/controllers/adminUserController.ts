import type { AdminUserListResponse, AdminUserResponse, AdminUserStatsResponse, ClosureDependency, RemoveUserResponse, UserStatusResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { recordAudit } from '../services/auditLog.ts';
import { blockUser, getUser, listUsers, removeUser, unblockUser, userStats, type StatusChange } from '../services/adminUsers.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { blockUserRequest, listUsersRequest, userRequest } from '../validators/adminUserValidator.ts';

// Admin user management (/api/v1/admin/users, docs/USER_MANAGEMENT.md). adminRoutes lets only admins in; the
// admin doing it is the one of the access token.

const me = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'User not found');

// GET /api/v1/admin/users?search=&status=&role=&registered=&from=&to=&lastLogin=&sortBy=&sortOrder=&page=&limit=
export const getUsers = async (req: Request, res: Reply<AdminUserListResponse>) => {
  res.json({ success: true, ...(await listUsers(validated(req, listUsersRequest).query)) });
};

// GET /api/v1/admin/users/stats
export const getUserStats = async (_req: Request, res: Reply<AdminUserStatsResponse>) => {
  res.json({ success: true, stats: await userStats() });
};

// GET /api/v1/admin/users/:id
export const getUserById = async (req: Request, res: Reply<AdminUserResponse>) => {
  const user = await getUser(me(req), validated(req, userRequest).params.id);
  if (!user) return notFound(res);
  res.json({ success: true, user });
};

const answer = async (res: Reply<UserStatusResponse>, result: StatusChange, done: (name: string) => string) => {
  if (!result.ok) {
    if (result.problem === 'not_found') return notFound(res);
    if (result.problem === 'self') return fail(res, 403, 'FORBIDDEN', 'You can’t block or unblock your own account.');
    if (result.problem === 'admin') return fail(res, 403, 'FORBIDDEN', 'Admin accounts can’t be blocked or unblocked here.');
    return fail(res, 409, 'CONFLICT', 'The account already has this status. The page shows it as it is now.');
  }
  res.json({ success: true, message: done(result.user.name), user: result.user, stats: await userStats() });
};

// PATCH /api/v1/admin/users/:id/block   { reason? }
export const block = async (req: Request, res: Reply<UserStatusResponse>) => {
  const { params, body } = validated(req, blockUserRequest);
  const result = await blockUser(me(req), params.id, body.reason);
  if (result.ok) {
    await recordAudit(
      req,
      {
        action: 'user.deactivated',
        category: 'user',
        status: 'WARNING',
        description: `Blocked ${result.user.name} and signed them out everywhere`,
        resourceType: 'user',
        resourceId: params.id,
        metadata: { targetName: result.user.name, reason: body.reason, sessionsEnded: result.sessionsEnded },
      },
      { critical: true },
    );
  }
  await answer(res, result, (name) => `${name} is blocked and signed out everywhere.`);
};

// PATCH /api/v1/admin/users/:id/unblock
export const unblock = async (req: Request, res: Reply<UserStatusResponse>) => {
  const { id } = validated(req, userRequest).params;
  const result = await unblockUser(me(req), id);
  if (result.ok) {
    await recordAudit(
      req,
      { action: 'user.activated', category: 'user', description: `Unblocked ${result.user.name}`, resourceType: 'user', resourceId: id, metadata: { targetName: result.user.name } },
      { critical: true },
    );
  }
  await answer(res, result, (name) => `${name} can sign in again.`);
};

/** What stands in the way, in words for the admin (the texts of closureDependencies are for the owner). */
const UNSETTLED: Record<ClosureDependency['type'], string> = {
  open_orders: 'orders not delivered yet',
  pending_refunds: 'refunds in progress',
  unpaid_orders: 'delivered orders not marked as paid',
  open_cancel_requests: 'cancellation requests waiting',
  seller_orders: 'shop orders to deliver',
  admin_account: 'admin access',
};

// DELETE /api/v1/admin/users/:id   Deletes the account for good; its email address can register again.
export const remove = async (req: Request, res: Reply<RemoveUserResponse>) => {
  const { id } = validated(req, userRequest).params;
  const result = await removeUser(me(req), id);
  if (!result.ok) {
    if (result.problem === 'unsettled') {
      const { dependencies } = result;
      const list = dependencies.map((d) => `${UNSETTLED[d.type]} (${d.count})`).join(', ');
      return fail(res, 409, 'CLOSURE_BLOCKED', `This user can’t be removed yet: ${list}. Settle them first, or block the user meanwhile.`, { dependencies });
    }
    if (result.problem === 'not_found') return notFound(res);
    if (result.problem === 'self') return fail(res, 403, 'FORBIDDEN', 'You can’t remove your own account.');
    return fail(res, 403, 'FORBIDDEN', 'Admin accounts can’t be removed here.');
  }
  await recordAudit(
    req,
    { action: 'user.removed', category: 'user', status: 'WARNING', description: `Removed a ${result.role} account`, resourceType: 'user', resourceId: id, metadata: { completed: result.completed } },
    { critical: true },
  );
  res.json({
    success: true,
    message: result.completed
      ? 'The account was deleted. Its email address can be used to register again.'
      : 'The account is closed, but deleting its data hasn’t finished. It is tried again automatically: see Account deletions.',
    completed: result.completed,
    stats: await userStats(),
  });
};
