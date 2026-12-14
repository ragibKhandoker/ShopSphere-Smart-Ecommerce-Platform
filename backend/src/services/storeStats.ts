import type { StoreStats } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Order, { unitsLeft } from '../models/Order.ts';
import Product, { LISTED } from '../models/Product.js';
import StoreFollow from '../models/StoreFollow.ts';
import { StoreDailyViews, StoreVisit } from '../models/StoreVisit.ts';
import type { Visitor } from '../utils/visitor.ts';
import { ratingSummary } from './reviews.ts';

// The numbers of a store. They are counted from the products, orders, reviews, follows and visits
// themselves: none is stored in the shop, so a seller has nothing to edit (docs/STORES.md).

type Id = mongoose.Types.ObjectId;

const DAY_MS = 86_400_000;
/** Guests of one network counted for one store within half an hour. */
const MAX_GUESTS_PER_NETWORK = 30;

/** YYYY-MM-DD in Bangladesh. */
const dayOf = (time: number) => new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

// ---------- Counting ----------

/** Units that were delivered and paid for: not cancelled ones, nor those still on their way. */
const unitsSold = async (seller: Id): Promise<number> => {
  const [row] = await Order.aggregate<{ units: number }>([
    { $match: { 'items.seller': seller, paymentStatus: 'paid', fulfillments: { $elemMatch: { seller, status: 'delivered' } } } },
    { $unwind: '$items' },
    { $match: { 'items.seller': seller } },
    { $group: { _id: null, units: { $sum: unitsLeft('$items') } } },
  ]);
  return row?.units ?? 0;
};

/** `since`: only from this day on. */
const viewsOf = async (seller: Id, since?: string): Promise<number> => {
  const [row] = await StoreDailyViews.aggregate<{ views: number }>([
    { $match: { seller, ...(since && { day: { $gte: since } }) } },
    { $group: { _id: null, views: { $sum: '$views' } } },
  ]);
  return row?.views ?? 0;
};

export const followerCount = (seller: Id) => StoreFollow.countDocuments({ seller });

type CountedStats = Omit<StoreStats, 'followers'>;

const countStats = async (seller: Id): Promise<CountedStats> => {
  const [products, sales, { rating, reviews }, views] = await Promise.all([
    Product.countDocuments({ ...LISTED, seller }),
    unitsSold(seller),
    ratingSummary(seller),
    viewsOf(seller),
  ]);
  return { products, sales, rating, reviews, views };
};

// ---------- For customers: kept for a minute ----------

const MAX_CACHED = 500;
const cache = new Map<string, { at: number; stats: Promise<CountedStats> }>();

const cacheMs = () => {
  const seconds = Number(process.env.STORE_STATS_CACHE_SECONDS || 60);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
};

/** Followers are always exact, so the number agrees with the Follow button. */
export const storeStats = async (seller: Id): Promise<StoreStats> => {
  const key = String(seller);
  let entry = cache.get(key);
  if (!entry || Date.now() - entry.at >= cacheMs()) {
    const fresh = { at: Date.now(), stats: countStats(seller) };
    entry = fresh;
    cache.delete(key); // to the end: the oldest is dropped first
    cache.set(key, fresh);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
    fresh.stats.catch(() => {
      if (cache.get(key) === fresh) cache.delete(key);
    });
  }
  const [stats, followers] = await Promise.all([entry.stats, followerCount(seller)]);
  return { ...stats, followers };
};

/** For the seller: always fresh, and how it has been going lately. */
export const sellerStats = async (seller: Id) => {
  const now = Date.now();
  const [stats, followers, viewsToday, views30Days, newFollowers30Days] = await Promise.all([
    countStats(seller),
    followerCount(seller),
    viewsOf(seller, dayOf(now)),
    viewsOf(seller, dayOf(now - 29 * DAY_MS)),
    StoreFollow.countDocuments({ seller, createdAt: { $gte: new Date(now - 30 * DAY_MS) } }),
  ]);
  return { ...stats, followers, viewsToday, views30Days, newFollowers30Days };
};

// ---------- Visits ----------

const isDuplicate = (err: unknown) => (err as { code?: unknown } | null)?.code === 11000;

/** Counts a visit, unless this visitor was already here in the last half hour. */
export const recordVisit = async (seller: Id, { visitor, network }: Visitor) => {
  if (network && (await StoreVisit.countDocuments({ seller, network })) >= MAX_GUESTS_PER_NETWORK) return;
  try {
    await StoreVisit.create({ seller, visitor, network });
  } catch (err) {
    if (isDuplicate(err)) return;
    throw err;
  }
  const count = () =>
    StoreDailyViews.updateOne({ seller, day: dayOf(Date.now()) }, { $inc: { views: 1 } }, { upsert: true });
  // The first two visitors of a day at once: one insert loses, and adds to the other's the second time.
  await count().catch((err) => {
    if (!isDuplicate(err)) throw err;
    return count();
  });
};
