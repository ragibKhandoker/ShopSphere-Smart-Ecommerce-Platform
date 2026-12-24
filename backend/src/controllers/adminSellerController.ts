import type { SellerApplicationListResponse, SellerCounts, SellerInfoResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import type mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { recordAudit } from '../services/auditLog.ts';
import { notify } from '../services/notifications.ts';
import { welcomeApprovedSeller } from '../services/welcome.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { shopNotice } from '../views/notifications/index.ts';
import { sellerResponse } from './authController.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { SELLER_STATUSES, listSellersRequest, reviewSellerRequest } from '../validators/sellerValidator.ts';

// Admin review of seller accounts: approve a shop so its products go on sale,
// or reject it (with a reason the seller sees), which also takes its products off sale.

interface SellerUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  avatar?: string;
  createdAt: Date;
  seller: Parameters<typeof sellerResponse>[0];
}

/** The shop's own commission (services/commission.ts), or null for the platform's. */
const ownRate = (seller: unknown) => {
  const rate = (seller as { commissionRate?: unknown }).commissionRate;
  return typeof rate === 'number' ? rate : null;
};

// GET /api/v1/admin/sellers?status=pending|approved|rejected&search=&page=&limit=
export const listSellers = async (req: Request, res: Reply<SellerApplicationListResponse>) => {
  const { status, search, page, limit } = validated(req, listSellersRequest).query;

  const filter: Record<string, unknown> = { role: 'seller', 'seller.status': status };
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ 'seller.shopName': re }, { name: re }, { email: re }];
  }

  const [users, total, counts] = await Promise.all([
    User.find(filter)
      .sort({ 'seller.appliedAt': status === 'pending' ? 1 : -1 }) // oldest application first while waiting
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .select('name email phone avatar createdAt seller')
      .lean(),
    User.countDocuments(filter),
    User.aggregate([{ $match: { role: 'seller' } }, { $group: { _id: '$seller.status', n: { $sum: 1 } } }]),
  ]);

  const ids = users.map((u) => u._id);
  const productCounts = await Product.aggregate([
    { $match: { seller: { $in: ids } } },
    { $group: { _id: '$seller', n: { $sum: 1 } } },
  ]);
  const productsBy = new Map(productCounts.map((p: { _id: mongoose.Types.ObjectId; n: number }) => [String(p._id), p.n]));

  res.json({
    success: true,
    sellers: (users as unknown as SellerUser[]).map((u) => ({
      id: String(u._id),
      name: u.name,
      email: u.email, // admins need it to contact the seller
      phone: u.phone ?? '',
      avatar: u.avatar ?? '',
      createdAt: u.createdAt,
      products: productsBy.get(String(u._id)) ?? 0,
      seller: { ...sellerResponse(u.seller), statusReason: u.seller.statusReason ?? '' },
      commissionRate: ownRate(u.seller),
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(
      SELLER_STATUSES.map((s) => [s, counts.find((c: { _id: string; n: number }) => c._id === s)?.n ?? 0]),
    ) as SellerCounts,
  });
};

// PATCH /api/v1/admin/sellers/:id/status   body: { status: 'approved' | 'rejected', reason? }
export const reviewSeller = async (req: Request, res: Reply<SellerInfoResponse>) => {
  const { params, body: data } = validated(req, reviewSellerRequest);

  const reviewedAt = new Date();
  const before = (await User.findOne({ _id: params.id, role: 'seller' }).select('seller.status').lean()) as { seller?: { status: string } } | null;
  // Only a shop that was set up can be reviewed: this must not make one without a name.
  const user = (await User.findOneAndUpdate(
    { _id: params.id, role: 'seller', 'seller.slug': { $exists: true } },
    { $set: { 'seller.status': data.status, 'seller.statusReason': data.reason, 'seller.reviewedAt': reviewedAt } },
    { returnDocument: 'after' },
  )
    .select('name seller')
    .lean()) as SellerUser | null;
  if (!user) return fail(res, 404, 'NOT_FOUND', 'Seller not found');

  // Approved: the shop's products are on sale. Rejected: they are hidden from the shop.
  await Product.updateMany({ seller: user._id }, { $set: { isActive: data.status === 'approved' } });
  await recordAudit(
    req,
    {
      action: 'seller.reviewed',
      category: 'business',
      status: data.status === 'approved' ? 'SUCCESS' : 'WARNING',
      severity: 'low',
      description: `Seller account ${data.status}: ${user.seller.shopName}`,
      resourceType: 'seller',
      resourceId: params.id,
      metadata: { shopName: user.seller.shopName, from: before?.seller?.status ?? null, to: data.status, reason: data.reason },
    },
    { critical: true },
  );
  // Saving the same decision again is no news.
  if (before?.seller?.status !== data.status) {
    await notify(user._id, `shop:${data.status}:${reviewedAt.getTime()}`, shopNotice(user.seller.shopName, data.status, data.reason));
    if (data.status === 'approved') await welcomeApprovedSeller(params.id);
  }

  res.json({
    success: true,
    message: data.status === 'approved' ? `${user.seller.shopName} is approved` : `${user.seller.shopName} was rejected`,
    seller: { ...sellerResponse(user.seller), statusReason: user.seller.statusReason ?? '' },
  });
};
