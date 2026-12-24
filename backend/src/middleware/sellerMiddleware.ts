import type { SellerStatus } from '@shopsphere/shared';
import type { NextFunction, Request, Response } from 'express';
import User from '../models/User.js';
import { fail } from '../utils/apiResponse.ts';
import type { AuthUser } from './authMiddleware.ts';

const MESSAGES: Record<Exclude<SellerStatus, 'approved'>, string> = {
  pending: 'Your seller account is waiting for approval. You can add products once an admin approves your shop.',
  rejected: 'Your seller application was not approved, so you can’t list products.',
};

// Use after authMiddleware + authorize('admin', 'seller'): admins pass; sellers only once
// their shop is approved. The status is read fresh from the database on every request.
export const requireApprovedSeller = async (req: Request, res: Response, next: NextFunction) => {
  const { id, role } = (req as Request & { user: AuthUser }).user;
  if (role === 'admin') return next();

  const user = (await User.findById(id).select('seller.status').lean()) as { seller?: { status?: SellerStatus } } | null;
  const status = user?.seller?.status ?? 'pending';
  if (!user?.seller) return fail(res, 403, 'SELLER_NOT_APPROVED', 'Set up your shop first. You can add products once an admin approves it.', { sellerStatus: status });
  if (status !== 'approved') {
    return fail(res, 403, 'SELLER_NOT_APPROVED', MESSAGES[status], { sellerStatus: status });
  }
  next();
};
