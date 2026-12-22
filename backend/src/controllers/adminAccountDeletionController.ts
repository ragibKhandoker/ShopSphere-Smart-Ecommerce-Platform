import type { AdminDeletionListResponse, AdminDeletionResponse, AdminDeletionRetryResponse, AdminDeletionStatsResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { deletionStats, getDeletion, listDeletions, retryDeletion } from '../services/accountClosure.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { deletionRequest, listDeletionsRequest } from '../validators/accountDataValidator.ts';

// Account deletions, for admins (/api/v1/admin/account-deletions). They show when and how each deletion
// went, never who the person was; a failed one can be started again. Nothing deleted can be restored.

const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Deletion request not found');

// GET /api/v1/admin/account-deletions?status=&search=&sortOrder=&page=&limit=
export const getAccountDeletions = async (req: Request, res: Reply<AdminDeletionListResponse>) => {
  res.json({ success: true, ...(await listDeletions(validated(req, listDeletionsRequest).query)) });
};

// GET /api/v1/admin/account-deletions/stats
export const getAccountDeletionStats = async (_req: Request, res: Reply<AdminDeletionStatsResponse>) => {
  res.json({ success: true, stats: await deletionStats() });
};

// GET /api/v1/admin/account-deletions/:id
export const getAccountDeletion = async (req: Request, res: Reply<AdminDeletionResponse>) => {
  const request = await getDeletion(validated(req, deletionRequest).params.id);
  if (!request) return notFound(res);
  res.json({ success: true, request });
};

// POST /api/v1/admin/account-deletions/:id/retry   Only a failed one; the admin is recorded on it.
export const retryAccountDeletion = async (req: Request, res: Reply<AdminDeletionRetryResponse>) => {
  const admin = (req as Request & { user: AuthUser }).user.id;
  const result = await retryDeletion(validated(req, deletionRequest).params.id, admin);
  if (!result.ok) {
    if (result.problem === 'not_found') return notFound(res);
    return fail(res, 409, 'DELETION_NOT_RETRYABLE', 'Only a failed deletion can be tried again.');
  }
  const done = result.request.status === 'completed';
  res.json({
    success: true,
    message: done ? 'The deletion has finished.' : result.request.status === 'failed' ? 'The deletion failed again. See the steps below.' : 'The deletion has started again.',
    request: result.request,
  });
};
