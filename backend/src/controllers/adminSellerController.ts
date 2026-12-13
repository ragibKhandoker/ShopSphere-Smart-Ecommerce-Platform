import type { SellerApplicationListResponse, SellerCounts, SellerInfoResponse, SellerStatus } from '@shopsphere/shared';
import type { Request } from 'express';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { sellerResponse } from './authController.ts';
import { pageParams, pickOption, validateSellerReview } from '../validators/sellerValidator.ts';

// Admin review of seller accounts: approve a shop so its products go on sale,
// or reject it (with a reason the seller sees), which also takes its products off sale.

const LIST_STATUSES = ['pending', 'approved', 'rejected'] as const satisfies readonly SellerStatus[];

interface SellerUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  avatar?: string;
  createdAt: Date;
  seller: Parameters<typeof sellerResponse>[0];
}

// GET /api/admin/sellers?status=pending|approved|rejected&search=&page=&limit=
export const listSellers = async (req: Request, res: Reply<SellerApplicationListResponse>) => {
  const status = pickOption<SellerStatus>(req.query.status, LIST_STATUSES, 'pending');
  if (!status) {
    return fail(res, 400, 'INVALID_QUERY', `status must be one of: ${LIST_STATUSES.join(', ')}`);
  }
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  const { limit, page, skip } = pageParams(req.query, 10);

  const filter: Record<string, unknown> = { role: 'seller', 'seller.status': status };
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ 'seller.shopName': re }, { name: re }, { email: re }];
  }

  const [users, total, counts] = await Promise.all([
    User.find(filter)
      .sort({ 'seller.appliedAt': status === 'pending' ? 1 : -1 }) // oldest application first while waiting
      .skip(skip)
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
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(
      LIST_STATUSES.map((s) => [s, counts.find((c: { _id: string; n: number }) => c._id === s)?.n ?? 0]),
    ) as SellerCounts,
  });
};

// PATCH /api/admin/sellers/:id/status   body: { status: 'approved' | 'rejected', reason? }
export const reviewSeller = async (req: Request, res: Reply<SellerInfoResponse>) => {
  const id = String(req.params.id);
  const notFound = () => fail(res, 404, 'NOT_FOUND', 'Seller not found');
  if (!mongoose.isValidObjectId(id)) return notFound();

  const { data, errors } = validateSellerReview(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const user = (await User.findOneAndUpdate(
    { _id: id, role: 'seller' },
    { $set: { 'seller.status': data.status, 'seller.statusReason': data.reason, 'seller.reviewedAt': new Date() } },
    { returnDocument: 'after' },
  )
    .select('name seller')
    .lean()) as SellerUser | null;
  if (!user) return notFound();

  // Approved: the shop's products are on sale. Rejected: they are hidden from the shop.
  await Product.updateMany({ seller: user._id }, { $set: { isActive: data.status === 'approved' } });

  res.json({
    success: true,
    message: data.status === 'approved' ? `${user.seller.shopName} is approved` : `${user.seller.shopName} was rejected`,
    seller: { ...sellerResponse(user.seller), statusReason: user.seller.statusReason ?? '' },
  });
};
