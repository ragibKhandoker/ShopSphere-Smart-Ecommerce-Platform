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
import Coupon from '../models/Coupon.ts';
import Product, { ORDERABLE } from '../models/Product.js';
import User from '../models/User.js';
import {
  checkCoupon,
  couponsOf,
  couponState,
  couponView,
  getWelcomeRules,
  saveWelcomeRules,
  type CouponDoc,
  type CouponProblem,
} from '../services/coupons.ts';
import { orderTotals } from '../services/orderTotals.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { cleanCouponCode, validateWelcomeRules } from '../validators/couponValidator.ts';
import { validateItems } from '../validators/orderValidator.ts';
import { pageParams, pickOption } from '../validators/sellerValidator.ts';

// Coupons of the signed-in customer, and the admin's list and rules.
// The customer always comes from the verified JWT, never from the request.

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

/** The same reply wherever a coupon is refused (here and when an order is placed). */
export const couponRefused = (res: Response, { status, code, message }: CouponProblem) =>
  fail(res, status, code, message, { errors: { couponCode: message } });

// GET /api/coupons/welcome-offer   (public) What a new member gets, for the sign-up page. Null: nothing.
export const getWelcomeOffer = async (_req: Request, res: Reply<WelcomeOfferResponse>) => {
  const { enabled, ...offer } = await getWelcomeRules();
  res.json({ success: true, offer: enabled ? offer : null });
};

// GET /api/coupons/my-coupons   Newest first.
export const getMyCoupons = async (req: Request, res: Reply<CouponListResponse>) => {
  res.json({ success: true, coupons: (await couponsOf(currentUserId(req))).map(couponView) });
};

// GET /api/coupons/:id   Someone else's coupon answers exactly like a missing one.
export const getCoupon = async (req: Request, res: Reply<CouponResponse>) => {
  const coupon = (await couponsOf(currentUserId(req))).find((c) => String(c._id) === req.params.id);
  if (!coupon) return fail(res, 404, 'NOT_FOUND', 'Coupon not found');
  res.json({ success: true, coupon: couponView(coupon) });
};

// POST /api/coupons/validate   body: { code, items: [{ productId, quantity }] }
// Tells what the coupon would take off this cart, with the prices from the database. The coupon is not
// used up: that happens when the order is placed, where everything is checked again.
export const validateCoupon = async (req: Request, res: Reply<ValidateCouponResponse>) => {
  const { items, error } = validateItems(req.body?.items);
  if (error) return validationError(res, { items: error });

  const products = (await Product.find({ _id: { $in: items.map((i) => i.productId) }, ...ORDERABLE })
    .select('price')
    .lean()) as unknown as { _id: mongoose.Types.ObjectId; price: number }[];
  const prices = new Map(products.map((p) => [String(p._id), p.price]));
  let itemsTotal = 0;
  for (const { productId, quantity } of items) {
    const price = prices.get(productId.toLowerCase());
    if (price === undefined) {
      return fail(res, 409, 'PRODUCT_UNAVAILABLE', 'A product in your cart is no longer available. Please remove it and try again.');
    }
    itemsTotal += price * quantity;
  }

  const check = await checkCoupon(cleanCouponCode(req.body?.code), currentUserId(req), itemsTotal);
  if (check.problem) return couponRefused(res, check.problem);
  res.json({ success: true, coupon: couponView(check.coupon), ...orderTotals(itemsTotal, check.discount) });
};

// ---------- Admin ----------

const LIST_STATES = ['all', 'active', 'used', 'expired'] as const satisfies readonly CouponFilter[];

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

// GET /api/admin/coupons?status=all|active|used|expired&search=&page=&limit=
// search: part of a coupon code or an email, or a whole user id.
export const listCoupons = async (req: Request, res: Reply<AdminCouponListResponse>) => {
  const state = pickOption(req.query.status, LIST_STATES, 'all');
  if (!state) return fail(res, 400, 'INVALID_QUERY', `status must be one of: ${LIST_STATES.join(', ')}`);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  const { limit, page, skip } = pageParams(req.query, 20);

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
      .skip(skip)
      .limit(limit)
      .populate('user', 'name email')
      .populate('redeemedOrder', 'orderNumber')
      .lean<AdminCoupon[]>(),
    Promise.all(LIST_STATES.map((s) => Coupon.countDocuments({ ...filter, ...stateFilter(s, now) }))),
  ]);
  const total = counts[LIST_STATES.indexOf(state)];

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
    counts: Object.fromEntries(LIST_STATES.map((s, i) => [s, counts[i]])) as Record<CouponFilter, number>,
  });
};

// GET /api/admin/coupons/settings
export const getCouponSettings = async (_req: Request, res: Reply<CouponSettingsResponse>) => {
  res.json({ success: true, settings: await getWelcomeRules() });
};

// PUT /api/admin/coupons/settings   body: { enabled, discountPercent, maxDiscount, minPurchase, validityDays }
// Applies to coupons created from now on.
export const updateCouponSettings = async (req: Request, res: Reply<SaveCouponSettingsResponse>) => {
  const { data, errors } = validateWelcomeRules(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);
  res.json({ success: true, message: 'Welcome coupon settings saved', settings: await saveWelcomeRules(data, currentUserId(req)) });
};
