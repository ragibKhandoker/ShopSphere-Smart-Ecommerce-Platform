import type { AdminUserListResponse, AdminUserResponse, AdminUserStatsResponse, UserStatusResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { blockUser, getUser, listUsers, unblockUser, userStats, type StatusChange } from '../services/adminUsers.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { blockUserRequest, listUsersRequest, userRequest } from '../validators/adminUserValidator.ts';

// Admin user management (/api/admin/users, docs/USER_MANAGEMENT.md). adminRoutes lets only admins in; the
// admin doing it is the one of the access token.

const me = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'User not found');

// GET /api/admin/users?search=&status=&role=&registered=&from=&to=&lastLogin=&sortBy=&sortOrder=&page=&limit=
export const getUsers = async (req: Request, res: Reply<AdminUserListResponse>) => {
  res.json({ success: true, ...(await listUsers(validated(req, listUsersRequest).query)) });
};

// GET /api/admin/users/stats
export const getUserStats = async (_req: Request, res: Reply<AdminUserStatsResponse>) => {
  res.json({ success: true, stats: await userStats() });
};

// GET /api/admin/users/:id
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

// PATCH /api/admin/users/:id/block   { reason? }
export const block = async (req: Request, res: Reply<UserStatusResponse>) => {
  const { params, body } = validated(req, blockUserRequest);
  await answer(res, await blockUser(me(req), params.id, body.reason), (name) => `${name} is blocked and signed out everywhere.`);
};

// PATCH /api/admin/users/:id/unblock
export const unblock = async (req: Request, res: Reply<UserStatusResponse>) => {
  await answer(res, await unblockUser(me(req), validated(req, userRequest).params.id), (name) => `${name} can sign in again.`);
};
