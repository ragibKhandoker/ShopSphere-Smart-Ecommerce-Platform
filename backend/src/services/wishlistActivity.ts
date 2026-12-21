// Recording wishlist additions and removals for seller analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Called by the
// wishlist controller after a change really happened (the product was not there and is now, or the other way round),
// so a request can't add a product to the counts without adding it to a wishlist. Only customers' wishlists count.
// One customer's repeats of the same change within WISHLIST_REPEAT_MINUTES count once, so toggling a product on and
// off is not growing demand. Never throws: a statistic mustn't break the wishlist.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { WISHLIST_REPEAT_MINUTES, wishlistEventDays } from '../config/discoveryConfig.ts';
import Product from '../models/Product.js';
import { ProductEventSeen } from '../models/ProductEngagement.ts';
import WishlistEvent from '../models/WishlistEvent.ts';
import { DAY_MS } from '../utils/days.ts';
import { accountVisitor } from '../utils/visitor.ts';

const isDuplicate = (err: unknown) => (err as { code?: unknown } | null)?.code === 11000;
const hash = (text: string) => crypto.createHash('sha256').update(text).digest('base64url');

/** True the first time within the repeat window. ProductEventSeen keeps it for its half hour. */
const firstTime = async (key: string) => {
  try {
    await ProductEventSeen.create({ key: hash(key) });
    return true;
  } catch (err) {
    if (isDuplicate(err)) return false;
    throw err;
  }
};

export const recordWishlistActivity = async (user: { id: string; role: string }, type: 'add' | 'remove', productIds: string[], at = new Date()) => {
  if (user.role !== 'customer' || !productIds.length) return;
  try {
    const customer = accountVisitor('wishlist', user.id).visitor;
    const ids = productIds.filter((id) => mongoose.isValidObjectId(id));
    const products = await Product.find({ _id: { $in: ids } }).select('_id seller').lean<{ _id: mongoose.Types.ObjectId; seller?: mongoose.Types.ObjectId }[]>();
    const window = Math.floor(at.getTime() / (WISHLIST_REPEAT_MINUTES * 60_000));
    const events = [];
    for (const p of products) {
      if (!(await firstTime(`wishlist|${customer}|${p._id}|${type}|${window}`))) continue;
      events.push({ product: p._id, seller: p.seller ?? null, type, customer, at, expiresAt: new Date(at.getTime() + wishlistEventDays() * DAY_MS) });
    }
    if (events.length) await WishlistEvent.insertMany(events, { ordered: false });
  } catch (err) {
    console.error('[wishlist-activity] Not recorded:', (err as Error).message);
  }
};
