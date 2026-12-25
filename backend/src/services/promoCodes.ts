import type { PromoCode, PromoCodeFilter, PromoCodeOverview, PromoCodeState, PromoCodeStats, PromoCodeType, PromoCodeUsage, SavePromoCodeRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Coupon from '../models/Coupon.ts';
import CouponUsage from '../models/CouponUsage.ts';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { hasTransactions } from '../utils/transaction.ts';
import { loadCategoryTree, subtree } from './categoryTree.ts';
import type { CartLineValue, CouponProblem } from './coupons.ts';
import { escapeRegex } from './productListing.ts';

// Promo codes: what admins do with them, and the rules that only they have. Checking and using a code
// starts in coupons.ts, which doesn't care what kind of coupon it is.
//
// How often a code was used is kept twice: `usedCount` on the code, for the limit of everyone together, and
// one CouponUsage for each order, for the limit of each customer. usedCount goes up before and down after the
// CouponUsage changes, so if the server stops in between (without transactions) it is too high, never too low.

type Id = mongoose.Types.ObjectId;

const isDuplicate = (err: unknown) => (err as { code?: number }).code === 11000;

export interface PromoDoc {
  _id: Id;
  code: string;
  category: 'promo';
  description?: string;
  type: PromoCodeType;
  value: number;
  maxDiscount?: number | null;
  minPurchase: number;
  startsAt?: Date | null;
  expiresAt?: Date | null;
  status: 'active' | 'disabled';
  usageLimit: number | null;
  perCustomerLimit?: number | null;
  newCustomersOnly?: boolean;
  categories?: Id[];
  products?: Id[];
  sellers?: Id[];
  usedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const isUsedUp = (c: PromoDoc) => c.usageLimit !== null && c.usedCount >= c.usageLimit;

export const promoState = (c: PromoDoc, now = new Date()): PromoCodeState => {
  if (c.status !== 'active') return 'disabled';
  if (c.expiresAt && c.expiresAt <= now) return 'expired';
  if (isUsedUp(c)) return 'used_up';
  return c.startsAt && c.startsAt > now ? 'scheduled' : 'active';
};

// ---------- Rules ----------

const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });

const refuse = (code: CouponProblem['code'], message: string): CouponProblem => ({ status: 409, code, message });
const USED_UP = refuse('COUPON_USED_UP', 'This coupon has reached its usage limit.');
const usedBefore = (limit: number) =>
  refuse('COUPON_USED', limit === 1 ? 'You have already used this coupon.' : `You have already used this coupon ${limit} times, which is the maximum.`);

/** Is the code only for some of the products? */
export const isSelective = (c: PromoDoc) => Boolean(c.categories?.length || c.products?.length || c.sellers?.length);

/** The lines the code takes something off. */
const coveredLines = async (c: PromoDoc, lines: CartLineValue[]) => {
  if (!isSelective(c)) return lines;
  const products = new Set(c.products?.map(String));
  const sellers = new Set(c.sellers?.map(String));
  const categories = new Set<string>();
  if (c.categories?.length) {
    const tree = await loadCategoryTree();
    for (const id of c.categories) for (const node of tree.byId.has(String(id)) ? subtree(tree.byId.get(String(id))!) : []) categories.add(node.id);
  }
  return lines.filter(
    (l) => products.has(l.productId) || (l.categoryId !== null && categories.has(l.categoryId)) || (l.sellerId !== null && sellers.has(l.sellerId)),
  );
};

/**
 * Without transactions, uses can be left over from orders that never got saved or whose cancelling wasn't
 * finished. Takes those away. true: there were some.
 */
const clearLeftovers = async (filter: { coupon: Id; user?: Id | string }) => {
  if (await hasTransactions()) return false;
  const usages = await CouponUsage.find(filter).select('order usedAt').lean();
  const orders = await Order.find({ _id: { $in: usages.map((u) => u.order) } }).select('status').lean();
  const statusOf = new Map(orders.map((o) => [String(o._id), o.status]));
  const left = usages.filter((u) => {
    const status = statusOf.get(String(u.order));
    return status ? status === 'cancelled' : Date.now() - u.usedAt.getTime() > 2 * 60_000;
  });
  for (const { order } of left) await releasePromo(order);
  return left.length > 0;
};

type PromoCheck = { problem: CouponProblem } | { problem: null; covered: CartLineValue[] };

/** May this customer use it for these products now? minPurchase is checked for every kind, in coupons.ts. */
export const checkPromo = async (c: PromoDoc, userId: Id | string, lines: CartLineValue[], session?: mongoose.ClientSession): Promise<PromoCheck> => {
  const state = promoState(c);
  if (state === 'disabled') return { problem: refuse('COUPON_DISABLED', 'This coupon is not active.') };
  if (state === 'scheduled') return { problem: refuse('COUPON_NOT_STARTED', `This coupon can be used from ${day(c.startsAt!)}.`) };
  if (state === 'expired') return { problem: refuse('COUPON_EXPIRED', 'This coupon has expired.') };
  if (state === 'used_up') {
    const fresh = (await clearLeftovers({ coupon: c._id })) && (await Coupon.findById(c._id).lean<PromoDoc>());
    if (!fresh || isUsedUp(fresh)) return { problem: USED_UP };
  }

  const usesOf = () => CouponUsage.countDocuments({ coupon: c._id, user: userId }).session(session ?? null);
  if (c.perCustomerLimit && (await usesOf()) >= c.perCustomerLimit) {
    const cleared = await clearLeftovers({ coupon: c._id, user: userId });
    if (!cleared || (await usesOf()) >= c.perCustomerLimit) return { problem: usedBefore(c.perCustomerLimit) };
  }
  if (c.newCustomersOnly && (await Order.exists({ user: userId, status: { $ne: 'cancelled' } }).session(session ?? null))) {
    return { problem: refuse('COUPON_NOT_ELIGIBLE', 'This coupon is only for your first order.') };
  }

  const covered = await coveredLines(c, lines);
  if (!covered.length) return { problem: refuse('COUPON_NOT_APPLICABLE', 'This coupon isn’t valid for the products in your cart.') };
  return { problem: null, covered };
};

// ---------- Using up ----------

const uncount = (coupon: Id, session?: mongoose.ClientSession) => Coupon.updateOne({ _id: coupon, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });

/**
 * Counts one use, for an order that is about to be saved. The limits hold whatever happens at the same time:
 * the one of everyone in the filter of the update, the one of each customer in the unique index on `slot`.
 */
export const redeemPromo = async (c: PromoDoc, userId: Id | string, orderId: Id | string, discount: number, session?: mongoose.ClientSession): Promise<CouponProblem | null> => {
  const now = new Date();
  const { modifiedCount } = await Coupon.updateOne(
    {
      _id: c._id,
      status: 'active',
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: [{ usageLimit: null }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }] },
      ],
    },
    { $inc: { usedCount: 1 } },
    { session },
  );
  if (!modifiedCount) return USED_UP;

  for (;;) {
    const taken = await CouponUsage.find({ coupon: c._id, user: userId }).select('slot').session(session ?? null).lean();
    if (c.perCustomerLimit && taken.length >= c.perCustomerLimit) {
      await uncount(c._id, session);
      return usedBefore(c.perCustomerLimit);
    }
    const slots = new Set(taken.map((u) => u.slot));
    let slot = 0;
    while (slots.has(slot)) slot++;
    try {
      await CouponUsage.create([{ coupon: c._id, user: userId, order: orderId, slot, discount, usedAt: now }], { session });
      return null;
    } catch (err) {
      // Another order of this customer just took that number. A transaction is over then and has to start again.
      if (isDuplicate(err) && !session && (err as { keyPattern?: object }).keyPattern && 'slot' in (err as { keyPattern: object }).keyPattern) continue;
      if (!session) await uncount(c._id);
      throw err;
    }
  }
};

/** Takes the use of an order away again. Safe to repeat. */
export const releasePromo = async (orderId: Id | string, session?: mongoose.ClientSession) => {
  const usage = await CouponUsage.findOneAndDelete({ order: orderId }, { session }).lean();
  if (usage) await uncount(usage.coupon, session);
};

// ---------- Admin ----------

type WithNames = Omit<PromoDoc, 'categories' | 'products' | 'sellers'> & {
  categories?: ({ _id: Id; name: string } | null)[];
  products?: ({ _id: Id; title: string; image?: string } | null)[];
  sellers?: ({ _id: Id; seller?: { shopName?: string } } | null)[];
};

/** The codes that still work, or will, and are for this category by name. */
export const promoCodesFor = async (categoryId: Id): Promise<string[]> => {
  const codes = await Coupon.find({ category: 'promo', categories: categoryId, status: 'active', $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] })
    .select('code')
    .sort({ code: 1 })
    .lean();
  return codes.map((c) => c.code);
};

// Deleted ones stay in the lists as null, so a code whose choices are all gone isn't taken for one without any.
const options = { retainNullValues: true };
const NAMES = [
  { path: 'categories', select: 'name', model: Category, options },
  { path: 'products', select: 'title image', model: Product, options },
  { path: 'sellers', select: 'seller.shopName', model: User, options },
];

const present = <T>(list: (T | null)[] = []) => list.filter((x): x is T & {} => x !== null);

const promoView = (c: WithNames, now = new Date()): BeforeJson<PromoCode> => ({
  id: String(c._id),
  code: c.code,
  description: c.description ?? '',
  type: c.type,
  value: c.value,
  maxDiscount: c.maxDiscount ?? null,
  minPurchase: c.minPurchase,
  usageLimit: c.usageLimit ?? null,
  perCustomerLimit: c.perCustomerLimit ?? null,
  newCustomersOnly: c.newCustomersOnly ?? false,
  enabled: c.status === 'active',
  state: promoState({ ...c, usageLimit: c.usageLimit ?? null } as unknown as PromoDoc, now),
  usedCount: c.usedCount,
  startsAt: c.startsAt ?? null,
  expiresAt: c.expiresAt ?? null,
  everything: !isSelective(c as unknown as PromoDoc),
  categories: present(c.categories).map(({ _id, name }) => ({ id: String(_id), name })),
  products: present(c.products).map(({ _id, title, image }) => ({ id: String(_id), title, image: image ?? '' })),
  sellers: present(c.sellers).map(({ _id, seller }) => ({ id: String(_id), shopName: seller?.shopName ?? '' })),
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export const findPromo = async (id: string) => {
  const promo = await Coupon.findOne({ _id: id, category: 'promo' }).populate(NAMES).lean<WithNames>();
  return promo && promoView(promo);
};

/** The same states as promoState(), as a database filter. */
const stateFilter = (state: PromoCodeFilter, now: Date): Record<string, unknown> => {
  const open = { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
  const usedUp = { usageLimit: { $ne: null }, $expr: { $gte: ['$usedCount', '$usageLimit'] } };
  switch (state) {
    case 'disabled':
      return { status: 'disabled' };
    case 'expired':
      return { status: 'active', expiresAt: { $ne: null, $lte: now } };
    case 'used_up':
      return { status: 'active', $and: [open, usedUp] };
    case 'scheduled':
      return { status: 'active', $and: [open, { $nor: [usedUp] }, { startsAt: { $gt: now } }] };
    case 'active':
      return { status: 'active', $and: [open, { $nor: [usedUp] }, { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] }] };
    default:
      return {};
  }
};

export const PROMO_FILTERS = ['all', 'active', 'scheduled', 'used_up', 'expired', 'disabled'] as const satisfies readonly PromoCodeFilter[];

export const listPromos = async ({ status, search, skip, limit }: { status: PromoCodeFilter; search: string; skip: number; limit: number }) => {
  const now = new Date();
  const text = search && new RegExp(escapeRegex(search), 'i');
  const filter: Record<string, unknown> = { category: 'promo', ...(text && { $or: [{ code: text }, { description: text }] }) };
  const inState = (s: PromoCodeFilter): Record<string, unknown> => ({ $and: [filter, stateFilter(s, now)] });
  const [promos, counts] = await Promise.all([
    Coupon.find(inState(status)).sort({ createdAt: -1 }).skip(skip).limit(limit).populate(NAMES).lean<WithNames[]>(),
    Promise.all(PROMO_FILTERS.map((s) => Coupon.countDocuments(inState(s)))),
  ]);
  return {
    promoCodes: promos.map((c) => promoView(c, now)),
    total: counts[PROMO_FILTERS.indexOf(status)],
    counts: Object.fromEntries(PROMO_FILTERS.map((s, i) => [s, counts[i]])) as Record<PromoCodeFilter, number>,
  };
};

/** Midnight in Bangladesh at the start of a day. */
const startOf = (date: string) => new Date(`${date}T00:00:00+06:00`);
/** The last moment of that day: "until 12 January" includes the 12th. */
const endOf = (date: string) => new Date(startOf(date).getTime() + 86_400_000 - 1);

const fieldsOf = (form: SavePromoCodeRequest, adminId: string) => ({
  code: form.code,
  description: form.description,
  type: form.type,
  value: form.value,
  maxDiscount: form.maxDiscount,
  minPurchase: form.minPurchase,
  // The schema's type doesn't say that null is fine.
  usageLimit: form.usageLimit as number,
  perCustomerLimit: form.perCustomerLimit,
  newCustomersOnly: form.newCustomersOnly,
  status: form.enabled ? ('active' as const) : ('disabled' as const),
  startsAt: form.startDate && startOf(form.startDate),
  expiresAt: form.endDate && endOf(form.endDate),
  categories: form.categories,
  products: form.products,
  sellers: form.sellers,
  updatedBy: adminId,
});

type Saved = { promoCode: BeforeJson<PromoCode> } | { problem: 'not_found' } | { errors: Record<string, string>; conflict?: boolean };

const CODE_TAKEN = { errors: { code: 'There is already a coupon with this code' }, conflict: true };

/** Categories and products that were deleted meanwhile, and shops that can't sell (any more). */
const missingIn = async ({ categories, products, sellers }: Pick<SavePromoCodeRequest, 'categories' | 'products' | 'sellers'>): Promise<{ errors: Record<string, string> } | null> => {
  const [c, p, s] = await Promise.all([
    Category.countDocuments({ _id: { $in: categories } }),
    Product.countDocuments({ _id: { $in: products } }),
    User.countDocuments({ _id: { $in: sellers }, role: 'seller', 'seller.status': 'approved' }),
  ]);
  if (c < categories.length) return { errors: { categories: 'One of these categories doesn’t exist any more' } };
  if (p < products.length) return { errors: { products: 'One of these products doesn’t exist any more' } };
  return s < sellers.length ? { errors: { sellers: 'One of these shops isn’t an approved shop any more' } } : null;
};

export const createPromo = async (form: SavePromoCodeRequest, adminId: string): Promise<Saved> => {
  const missing = await missingIn(form);
  if (missing) return missing;
  try {
    const { _id } = await Coupon.create({ ...fieldsOf(form, adminId), category: 'promo' });
    return { promoCode: (await findPromo(String(_id)))! };
  } catch (err) {
    if (isDuplicate(err)) return CODE_TAKEN;
    throw err;
  }
};

/** Orders already placed keep their discount. A code that was used keeps its name, because those orders show it. */
export const updatePromo = async (id: string, form: SavePromoCodeRequest, adminId: string): Promise<Saved> => {
  const current = await Coupon.findOne({ _id: id, category: 'promo' }).lean<PromoDoc>();
  if (!current) return { problem: 'not_found' };
  const RENAMED = { errors: { code: 'This code was already used, so its name can’t be changed' }, conflict: true };
  if (form.code !== current.code && current.usedCount) return RENAMED;
  if (form.usageLimit !== null && form.usageLimit < current.usedCount) {
    return { errors: { usageLimit: `It was already used ${current.usedCount} times. Switch the code off to stop it.` } };
  }
  // Something chosen before may have been deleted since: that is no reason to refuse the rest.
  const added = (ids: string[], before: Id[] = []) => ids.filter((id) => !before.some((b) => String(b) === id));
  const missing = await missingIn({
    categories: added(form.categories, current.categories),
    products: added(form.products, current.products),
    sellers: added(form.sellers, current.sellers),
  });
  if (missing) return missing;
  try {
    const { matchedCount } = await Coupon.updateOne({ _id: id, ...(form.code !== current.code && { usedCount: 0 }) }, { $set: fieldsOf(form, adminId) }, { runValidators: true });
    return matchedCount ? { promoCode: (await findPromo(id))! } : RENAMED;
  } catch (err) {
    if (isDuplicate(err)) return CODE_TAKEN;
    throw err;
  }
};

export const setPromoEnabled = async (id: string, enabled: boolean, adminId: string) => {
  await Coupon.updateOne({ _id: id, category: 'promo' }, { $set: { status: enabled ? 'active' : 'disabled', updatedBy: adminId } });
  return findPromo(id);
};

/** Only a code that no order has. */
export const deletePromo = async (id: string): Promise<'deleted' | 'not_found' | 'used'> => {
  if (!(await Coupon.exists({ _id: id, category: 'promo' }))) return 'not_found';
  const { deletedCount } = await Coupon.deleteOne({ _id: id, category: 'promo', usedCount: 0 });
  return deletedCount ? 'deleted' : 'used';
};

/** All codes together. */
export const promoOverview = async (): Promise<PromoCodeOverview> => {
  const now = new Date();
  const count = (state: PromoCodeFilter) => Coupon.countDocuments({ $and: [{ category: 'promo' }, stateFilter(state, now)] });
  const [totalCodes, activeCodes, expiredCodes, [sums], top] = await Promise.all([
    count('all'),
    count('active'),
    count('expired'),
    CouponUsage.aggregate<{ orders: number; totalDiscount: number }>([{ $group: { _id: null, orders: { $sum: 1 }, totalDiscount: { $sum: '$discount' } } }]),
    CouponUsage.aggregate<{ _id: Id; orders: number; totalDiscount: number; promo: PromoDoc }>([
      { $group: { _id: '$coupon', orders: { $sum: 1 }, totalDiscount: { $sum: '$discount' } } },
      { $sort: { orders: -1, totalDiscount: -1, _id: -1 } },
      { $limit: 5 },
      { $lookup: { from: Coupon.collection.name, localField: '_id', foreignField: '_id', as: 'promo' } },
      { $unwind: '$promo' },
    ]),
  ]);
  return {
    totalCodes,
    activeCodes,
    expiredCodes,
    orders: sums?.orders ?? 0,
    totalDiscount: sums?.totalDiscount ?? 0,
    topCodes: top.map(({ _id, orders, totalDiscount, promo }) => ({ id: String(_id), code: promo.code, state: promoState(promo, now), orders, totalDiscount })),
  };
};

type UsageRow = {
  _id: Id;
  usedAt: Date;
  discount: number;
  user: { _id: Id; name: string; email: string } | null;
  order: { _id: Id; orderNumber: string; total: number; status: 'placed' | 'shipped' | 'delivered' | 'cancelled' } | null;
};

export const promoAnalytics = async (id: string, skip: number, limit: number) => {
  const coupon = new mongoose.Types.ObjectId(id);
  const [usages, [sums]] = await Promise.all([
    CouponUsage.find({ coupon })
      .sort({ usedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate('user', 'name email')
      .populate('order', 'orderNumber total status')
      .lean() as unknown as Promise<UsageRow[]>,
    CouponUsage.aggregate<PromoCodeStats>([
      { $match: { coupon } },
      { $lookup: { from: Order.collection.name, localField: 'order', foreignField: '_id', pipeline: [{ $project: { total: 1 } }], as: 'placed' } },
      { $group: { _id: '$user', orders: { $sum: 1 }, totalDiscount: { $sum: '$discount' }, orderValue: { $sum: { $sum: '$placed.total' } } } },
      { $group: { _id: null, customers: { $sum: 1 }, orders: { $sum: '$orders' }, totalDiscount: { $sum: '$totalDiscount' }, orderValue: { $sum: '$orderValue' } } },
      { $project: { _id: 0 } },
    ]),
  ]);
  const stats: PromoCodeStats = sums ?? { orders: 0, customers: 0, totalDiscount: 0, orderValue: 0 };
  return {
    stats,
    usages: usages.map(
      (u): BeforeJson<PromoCodeUsage> => ({
        id: String(u._id),
        usedAt: u.usedAt,
        discount: u.discount,
        customer: u.user && { id: String(u.user._id), name: u.user.name, email: u.user.email },
        order: u.order && { id: String(u.order._id), orderNumber: u.order.orderNumber, total: u.order.total, status: u.order.status },
      }),
    ),
  };
};
