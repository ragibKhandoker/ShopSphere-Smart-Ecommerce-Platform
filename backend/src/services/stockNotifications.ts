import type { StockNotification as Contract, WishlistItemStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Product, { LIVE, ORDERABLE } from '../models/Product.js';
import StockNotification from '../models/StockNotification.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { backInStockNotice } from '../views/notifications/index.ts';
import { shopProductJson } from './campaignPricing.ts';
import { closeWithoutEmail } from './emailHooks.ts';
import { queueEmail } from './emailService.ts';
import { wants } from './notificationPreferences.ts';
import { notify } from './notifications.ts';
import { statusOf } from './wishlist.ts';

// "Notify me when available" (docs/STOCK_NOTIFICATIONS.md).
//
//   subscribeToStock()    a customer or a guest wants an email about an out-of-stock product
//   announceRestock()     a product went from unavailable to available: queues an email for everyone waiting.
//                         Called after every stock change that can do that (product form, cancelled orders)
//   sweepRestocks()       every half minute: finds products that came back without anybody calling it (a crash
//                         in between, a shop approved again, a change made in the database)
//
// The emails go through the email queue (services/emailService.ts): its retries and its log. Its hook
// (services/emailHooks.ts) marks a subscription as notified, only once the email was delivered. An account that
// switched these emails off is told on the site only, and is notified with that.

type Id = mongoose.Types.ObjectId;

/** How many products one address can wait for at a time, so nobody fills a stranger's inbox. */
export const MAX_WAITING = 50;

type Sellable = Parameters<typeof statusOf>[0];

/** On sale and in stock: the same as ORDERABLE with stock, for a product that is loaded already. */
export const canBeBought = (product: unknown) => statusOf(product as Sellable) === 'available';

// ---------- Subscribing ----------

/** An account that would hear nothing: these alerts are switched off on the site and by email. */
export const alertsOff = async (userId: string) =>
  !(await wants(userId, 'backInStockAlerts', 'inApp')) && !(await wants(userId, 'backInStockAlerts', 'email'));

/** The address of the account as it is now. */
export const accountEmail = async (userId: string) =>
  ((await User.findById(userId).select('email').lean()) as { email?: string } | null)?.email;

export type SubscribeResult = 'added' | 'existing' | 'not_found' | 'not_sold' | 'in_stock' | 'too_many';

export const subscribeToStock = async ({ productId, email, userId }: { productId: string; email: string; userId?: string }): Promise<SubscribeResult> => {
  const product = await Product.findOne({ _id: productId, ...LIVE }).select('title image isActive status availability stock').lean();
  if (!product) return 'not_found';
  const now = statusOf(product as Sellable);
  if (now === 'available') return 'in_stock';
  if (now !== 'out_of_stock') return 'not_sold';

  const waiting = { product: product._id, status: 'pending' as const };
  const user = userId ? new mongoose.Types.ObjectId(userId) : null;
  // Asked before with this address, or with the address the account had then.
  if (await StockNotification.exists({ ...waiting, $or: [{ email }, ...(user ? [{ user }] : [])] })) {
    // Asked as a guest before signing in: it belongs to the account now.
    if (user) await StockNotification.updateOne({ ...waiting, email, user: null }, { $set: { user } });
    return 'existing';
  }
  if ((await StockNotification.countDocuments({ email, status: 'pending' })) >= MAX_WAITING) return 'too_many';
  try {
    await StockNotification.create({ product: product._id, email, user, productTitle: String(product.title), productImage: String(product.image ?? '') });
  } catch (err) {
    // Two clicks at the same moment: the unique index lets one in.
    if ((err as { code?: number }).code === 11000) return 'existing';
    throw err;
  }
  return 'added';
};

// ---------- The customer's own list ----------

interface Doc {
  _id: Id;
  product: Id;
  productTitle: string;
  productImage: string;
  status: Contract['status'];
  createdAt: Date;
  notifiedAt: Date | null;
}

const listItem = (doc: Doc, product: InstanceType<typeof Product> | undefined): BeforeJson<Contract> => {
  const status: WishlistItemStatus = product ? statusOf(product as Sellable) : 'unavailable';
  const onSale = product && status !== 'unavailable' ? product : null;
  return {
    id: String(doc._id),
    product: {
      id: onSale ? String(onSale._id) : null,
      title: product ? String(product.title) : doc.productTitle,
      brand: String(product?.brand ?? ''),
      image: String((product ? product.image : doc.productImage) ?? ''),
      // What it costs in the shop now, with a running flash sale.
      price: onSale ? shopProductJson(onSale).price : null,
      status,
    },
    status: doc.status,
    createdAt: doc.createdAt,
    notifiedAt: doc.notifiedAt,
  };
};

const withProducts = async (docs: Doc[]) => {
  const products = new Map((await Product.find({ _id: { $in: docs.map((d) => d.product) } })).map((p) => [String(p._id), p]));
  return docs.map((d) => listItem(d, products.get(String(d.product))));
};

/** Newest first. */
export const listOwn = async (userId: string, { page, limit }: { page: number; limit: number }) => {
  const filter = { user: new mongoose.Types.ObjectId(userId) };
  const [docs, total] = await Promise.all([
    StockNotification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).lean() as unknown as Promise<Doc[]>,
    StockNotification.countDocuments(filter),
  ]);
  return { subscriptions: await withProducts(docs), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** Cancels one that is waiting. An email that is in the queue already is dropped when its turn comes. */
export const cancelOwn = async (userId: string, id: string): Promise<BeforeJson<Contract> | 'not_found' | 'closed'> => {
  const own = { _id: id, user: new mongoose.Types.ObjectId(userId) };
  const doc = (await StockNotification.findOneAndUpdate(
    { ...own, status: 'pending' },
    { $set: { status: 'cancelled', closedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean()) as unknown as Doc | null;
  if (doc) return (await withProducts([doc]))[0];
  return (await StockNotification.exists(own)) ? 'closed' : 'not_found';
};

/** The product was deleted: nobody can be told about it any more. */
export const forgetStockNotifications = (productId: Id) =>
  StockNotification.updateMany({ product: productId, status: 'pending' }, { $set: { status: 'cancelled', closedAt: new Date() } });

// ---------- Back in stock ----------

const PAGE = 200;
/** Saved at the same time. */
const AT_ONCE = 20;

interface Waiting {
  _id: Id;
  user: Id | null;
  email: string;
  round: number;
}

interface Restocked {
  _id: Id;
  title: string;
  image?: string;
}

/**
 * Queues one subscription's email. The key names the subscription and its round, so the same restock seen twice
 * (two servers, two requests, a crash before `queuedAt` was saved) is still one email.
 */
const queueOne = async (sub: Waiting, product: Restocked, account?: { name: string; email: string }) => {
  const productId = String(product._id);
  const key = `back-in-stock:${sub._id}:${sub.round}`;
  const notice = backInStockNotice({ productId, title: product.title });
  if (sub.user && account && !(await wants(sub.user, 'backInStockAlerts', 'email'))) {
    const onSite = await wants(sub.user, 'backInStockAlerts', 'inApp');
    if (onSite && !(await notify(sub.user, key, notice))) return false;
    await closeWithoutEmail(sub._id, sub.round, onSite);
    return onSite;
  }
  const saved = await queueEmail({
    key,
    to: account?.email ?? sub.email,
    template: 'backInStock',
    data: { name: account?.name ?? '', productId, title: product.title, image: product.image ?? '', subscription: String(sub._id), round: sub.round },
    ...(sub.user && { user: sub.user }),
    bulk: true,
  });
  if (!saved) return false; // logged; the next sweep tries again
  await StockNotification.updateOne({ _id: sub._id, status: 'pending', round: sub.round, queuedAt: null }, { $set: { queuedAt: new Date(), failedAt: null } });
  if (sub.user && account) await notify(sub.user, key, notice);
  return true;
};

/**
 * Queues an email for everyone waiting for this product, if it can be bought now. `missedOnly` leaves out the
 * ones whose email was given up before: those get another try at the next real restock, not every half minute.
 */
const queueFor = async (productId: Id | string, missedOnly: boolean) => {
  const product = (await Product.findOne({ _id: productId, ...ORDERABLE, stock: { $gt: 0 } }).select('title image').lean()) as Restocked | null;
  if (!product) return 0;
  let queued = 0;
  let after: Id | null = null;
  for (;;) {
    const subs = (await StockNotification.find({
      product: product._id,
      status: 'pending',
      queuedAt: null,
      ...(missedOnly && { failedAt: null }),
      ...(after && { _id: { $gt: after } }),
    })
      .sort({ _id: 1 })
      .limit(PAGE)
      .select('user email round')
      .lean()) as unknown as Waiting[];
    if (!subs.length) break;
    const users = (await User.find({ _id: { $in: subs.flatMap((s) => s.user ?? []) } }).select('name email').lean()) as unknown as { _id: Id; name: string; email: string }[];
    const accounts = new Map(users.map((u) => [String(u._id), u]));
    for (let i = 0; i < subs.length; i += AT_ONCE) {
      const done = await Promise.all(subs.slice(i, i + AT_ONCE).map((s) => queueOne(s, product, s.user ? accounts.get(String(s.user)) : undefined)));
      queued += done.filter(Boolean).length;
    }
    after = subs[subs.length - 1]._id;
  }
  if (queued && process.env.NODE_ENV !== 'test') console.log(`[stock] “${product.title}” is back: emails queued for ${queued} waiting`);
  return queued;
};

/**
 * These products just went from unavailable to available. Never throws, and the request that changed the stock
 * doesn't wait for it: call it without `await`.
 */
export const announceRestock = async (productIds: (Id | string)[]) => {
  for (const id of new Set(productIds.map(String))) {
    await queueFor(id, false).catch((err: Error) => console.error(`[stock] customers waiting for ${id} not told yet:`, err.message));
  }
};

/** Whatever announceRestock() missed. Only subscriptions without an email so far, so it can't repeat one. */
export const sweepRestocks = async () => {
  const waitedFor = await StockNotification.distinct('product', { status: 'pending', queuedAt: null, failedAt: null });
  if (!waitedFor.length) return 0;
  const back = await Product.find({ _id: { $in: waitedFor }, ...ORDERABLE, stock: { $gt: 0 } }).select('_id').lean();
  let queued = 0;
  for (const { _id } of back) queued += await queueFor(_id as Id, true);
  return queued;
};
