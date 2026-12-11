import type { NextFunction, Request, Response } from 'express';
import User from '../models/User.js';

type AuthUser = { id: string; role: 'customer' | 'seller' | 'admin' };

const MESSAGES: Record<string, string> = {
  pending: 'Your seller account is waiting for approval. You can add products once an admin approves your shop.',
  rejected: 'Your seller application was not approved, so you can’t list products.',
};

// Use after authMiddleware + authorize('admin', 'seller'): admins pass; sellers only once
// their shop is approved. The status is read fresh from the database on every request.
export const requireApprovedSeller = async (req: Request, res: Response, next: NextFunction) => {
  const { id, role } = (req as Request & { user: AuthUser }).user;
  if (role === 'admin') return next();

  const user = (await User.findById(id).select('seller.status').lean()) as { seller?: { status?: string } } | null;
  const status = user?.seller?.status ?? 'pending';
  if (status !== 'approved') {
    return res.status(403).json({ success: false, message: MESSAGES[status] ?? MESSAGES.pending, sellerStatus: status });
  }
  next();
};
