import type {
  AdminCouponListResponse,
  CouponFilter,
  CouponListResponse,
  CouponResponse,
  CouponSettingsResponse,
  SaveCouponSettingsResponse,
  ValidateCouponResponse,
  WelcomeOfferResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import Coupon from '../models/Coupon.ts';
import Product, { ORDERABLE } from '../models/Product.js';
import User from '../models/User.js';
import {
  appliedCoupon,
  checkCoupon,
  couponsOf,
  couponState,
  couponView,
  getWelcomeRules,
  saveWelcomeRules,
  type CouponDoc,
  type CouponProblem,
} from '../services/coupons.ts';
import { currentPrices } from '../services/campaignPricing.ts';
import { orderTotals, sumOf, valuesOf } from '../services/orderTotals.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import {
  COUPON_FILTERS,
  couponRequest,
  couponSettingsRequest,
  listCouponsRequest,
  validateCouponRequest,
} from '../validators/couponValidator.ts';

// Coupons of the signed-in customer, and the admin's list and rules.
// The customer always comes from the verified JWT, never from the request.

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

/** The same reply wherever a coupon is refused (here and when an order is placed). */
export const couponRefused = (res: Response, { status, code, message }: CouponProblem) =>
  fail(res, status, code, message, { errors: { couponCode: message } });

// GET /api/v1/coupons/welcome-offer   (public) What a new member gets, for the sign-up page. Null: nothing.
export const getWelcomeOffer = async (_req: Request, res: Reply<WelcomeOfferResponse>) => {
  const { enabled, ...offer } = await getWelcomeRules();
  res.json({ success: true, offer: enabled ? offer : null });
};

// GET /api/v1/coupons/my-coupons   Newest first.
export const getMyCoupons = async (req: Request, res: Reply<CouponListResponse>) => {
  res.json({ success: true, coupons: (await couponsOf(currentUserId(req))).map(couponView) });
};

// GET /api/v1/coupons/:id   Someone else's coupon answers exactly like a missing one.
export const getCoupon = async (req: Request, res: Reply<CouponResponse>) => {
  const { id } = validated(req, couponRequest).params;
  const coupon = (await couponsOf(currentUserId(req))).find((c) => String(c._id) === id);
  if (!coupon) return fail(res, 404, 'NOT_FOUND', 'Coupon not found');
  res.json({ success: true, coupon: couponView(coupon) });
};

// POST /api/v1/coupons/validate   body: { code, items: [{ productId, quantity }] }
// Tells what the coupon would take off this cart, with the prices from the database. The coupon is not
// used up: that happens when the order is placed, where everything is checked again.
export const validateCoupon = async (req: Request, res: Reply<ValidateCouponResponse>) => {
  const { items, code } = validated(req, validateCouponRequest).body;

  const products = (await Product.find({ _id: { $in: items.map((i) => i.productId) }, ...ORDERABLE })
    .select('price stock categoryId seller')
    .lean()) as unknown as { _id: mongoose.Types.ObjectId; price: number; stock: number; categoryId?: unknown; seller?: unknown }[];
  // Campaign prices count as the products' prices (docs/CAMPAIGNS.md: coupons apply on top of them).
  const now = await currentPrices(products, currentUserId(req));
  for (const p of products) p.price = now.get(String(p._id))!.price;
  const found = new Map(products.map((p) => [String(p._id), p]));
  if (items.some((i) => !found.has(i.productId))) {
    return fail(res, 409, 'PRODUCT_UNAVAILABLE', 'A product in your cart is no longer available. Please remove it and try again.');
  }
  const lines = valuesOf(
    items.map(({ productId, quantity }) => {
      const { price, categoryId, seller } = found.get(productId)!;
      return { productId, quantity, price, categoryId: categoryId ? String(categoryId) : null, sellerId: seller ? String(seller) : null };
    }),
  );

  const check = await checkCoupon(code, currentUserId(req), lines);
  if (check.problem) return couponRefused(res, check.problem);
  res.json({
    success: true,
    coupon: appliedCoupon(check),
    prices: products.map((p) => ({ productId: String(p._id), price: p.price })),
    ...orderTotals(sumOf(lines), check),
  });
};

// ---------- Admin ----------

/** The same states as couponState(), as a database filter. */
const stateFilter = (state: CouponFilter, now: Date): Record<string, unknown> => {
  const used = { $gte: ['$usedCount', '$usageLimit'] };
  if (state === 'used') return { $expr: used };
  if (state === 'active') return { $expr: { $not: used }, status: 'active', expiresAt: { $gt: now } };
  if (state === 'expired') return { $expr: { $not: used }, status: 'active', expiresAt: { $lte: now } };
  return {};
};

type AdminCoupon = Omit<CouponDoc, 'user' | 'redeemedOrder'> & {
  user: { _id: mongoose.Types.ObjectId; name: string; email: string } | null;
  redeemedOrder?: { _id: mongoose.Types.ObjectId; orderNumber: string } | null;
};

// GET /api/v1/admin/coupons?status=all|active|used|expired&search=&page=&limit=
// search: part of a coupon code or an email, or a whole user id.
export const listCoupons = async (req: Request, res: Reply<AdminCouponListResponse>) => {
  const { status: state, search, page, limit } = validated(req, listCouponsRequest).query;

  const filter: Record<string, unknown> = { category: 'welcome' };
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const userIds: unknown[] = await User.find({ email: re }).limit(500).distinct('_id');
    if (/^[a-f\d]{24}$/i.test(search)) userIds.push(new mongoose.Types.ObjectId(search));
    filter.$or = [{ code: re }, { user: { $in: userIds } }];
  }

  const now = new Date();
  const [coupons, counts] = await Promise.all([
    Coupon.find({ ...filter, ...stateFilter(state, now) })
      .sort({ createdAt: -1 })
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .populate('user', 'name email')
      .populate('redeemedOrder', 'orderNumber')
      .lean<AdminCoupon[]>(),
    Promise.all(COUPON_FILTERS.map((s) => Coupon.countDocuments({ ...filter, ...stateFilter(s, now) }))),
  ]);
  const total = counts[COUPON_FILTERS.indexOf(state)];

  res.json({
    success: true,
    coupons: coupons.map((c) => ({
      id: String(c._id),
      code: c.code,
      state: couponState(c as unknown as CouponDoc, now),
      type: c.type,
      value: c.value,
      maxDiscount: c.maxDiscount ?? null,
      minPurchase: c.minPurchase,
      createdAt: c.createdAt,
      expiresAt: c.expiresAt,
      customer: c.user && { id: String(c.user._id), name: c.user.name, email: c.user.email },
      redeemedAt: c.redeemedAt ?? null,
      redeemedDiscount: c.redeemedDiscount ?? null,
      order: c.redeemedOrder ? { id: String(c.redeemedOrder._id), orderNumber: c.redeemedOrder.orderNumber } : null,
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(COUPON_FILTERS.map((s, i) => [s, counts[i]])) as Record<CouponFilter, number>,
  });
};

// GET /api/v1/admin/coupons/settings
export const getCouponSettings = async (_req: Request, res: Reply<CouponSettingsResponse>) => {
  res.json({ success: true, settings: await getWelcomeRules() });
};

// PUT /api/v1/admin/coupons/settings   body: { enabled, discountPercent, maxDiscount, minPurchase, validityDays }
// Applies to coupons created from now on.
export const updateCouponSettings = async (req: Request, res: Reply<SaveCouponSettingsResponse>) => {
  const { body: rules } = validated(req, couponSettingsRequest);
  res.json({ success: true, message: 'Welcome coupon settings saved', settings: await saveWelcomeRules(rules, currentUserId(req)) });
};
