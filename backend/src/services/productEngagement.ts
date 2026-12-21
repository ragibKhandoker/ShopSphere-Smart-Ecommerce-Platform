import type { DiscoveryDevice, ProductEventType, ProductViewSource } from '@shopsphere/shared';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Product, { LISTED } from '../models/Product.js';
import { ENGAGEMENT_DAYS_KEPT, EVENT_REPEAT_MINUTES, MAX_GUESTS_PER_NETWORK, ProductEngagement, ProductEventSeen } from '../models/ProductEngagement.ts';
import ProductInteraction from '../models/ProductInteraction.ts';
import ProductView from '../models/ProductView.ts';
import { productViewDays, viewSessionMinutes } from '../config/discoveryConfig.ts';
import { DAY_MS, dayOf } from '../utils/days.ts';
import type { Visitor } from '../utils/visitor.ts';

// Counting product views and add-to-carts (docs/HOMEPAGE_SHELVES.md). The controller only calls this with
// the visitor's analytics consent. Each visitor counts once per product and kind of event per half hour;
// counters are per product and day, without anyone's identity. A signed-in customer's own views and carts
// are also kept for their For You shelf (models/ProductInteraction.ts). Each counted view is also logged for seller analytics
// (models/ProductView.ts, docs/PRODUCT_DISCOVERY_ANALYTICS.md), with where it came from and the kind of device.

const FIELD: Record<ProductEventType, 'views' | 'carts'> = { view: 'views', cart: 'carts' };

const hash = (text: string) => crypto.createHash('sha256').update(text).digest('base64url');
const isDuplicate = (err: unknown) => (err as { code?: unknown } | null)?.code === 11000;

/**
 * Records one event. Returns whether it counted: false for a product that isn't in the shop and for a repeat
 * within half an hour (views: within the session window). `userId`: the signed-in account (from its verified token), if any.
 * Never throws.
 */
export const recordProductEvent = async (
  productId: string,
  type: ProductEventType,
  who: Visitor,
  userId: string | null,
  view: { source?: ProductViewSource; device: DiscoveryDevice } = { device: 'desktop' },
) => {
  try {
    const product = await Product.findOne({ _id: productId, ...LISTED }).select('_id seller').lean<{ _id: mongoose.Types.ObjectId; seller?: mongoose.Types.ObjectId }>();
    if (!product) return false;
    const network = who.network ? hash(`${who.network}|${productId}|${type}`) : undefined;
    if (network && (await ProductEventSeen.countDocuments({ network }).limit(MAX_GUESTS_PER_NETWORK)) >= MAX_GUESTS_PER_NETWORK) return false;
    try {
      await ProductEventSeen.create({ key: hash(`${who.visitor}|${productId}|${type}`), network });
    } catch (err) {
      if (isDuplicate(err)) return false;
      throw err;
    }
    const now = Date.now();
    // A session window longer than the half hour above: the viewer's last counted view of the product.
    const session = viewSessionMinutes();
    if (type === 'view' && session > EVENT_REPEAT_MINUTES) {
      if (await ProductView.exists({ viewer: who.visitor, product: product._id, at: { $gt: new Date(now - session * 60_000) } })) return false;
    }
    const count = () =>
      ProductEngagement.updateOne(
        { product: product._id, day: dayOf(now) },
        { $inc: { [FIELD[type]]: 1 }, $setOnInsert: { expiresAt: new Date(now + ENGAGEMENT_DAYS_KEPT * DAY_MS) } },
        { upsert: true },
      );
    await Promise.all([
      // The first two events of a product's day at once: one insert loses, and adds to the other's the second time.
      count().catch((err) => {
        if (!isDuplicate(err)) throw err;
        return count();
      }),
      userId && mongoose.isValidObjectId(userId) ? ProductInteraction.create({ user: userId, product: product._id, type }) : null,
      type === 'view'
        ? ProductView.create({
            product: product._id,
            seller: product.seller ?? null,
            viewer: who.visitor,
            signedIn: Boolean(userId),
            at: new Date(now),
            source: view.source ?? 'direct',
            device: view.device,
            expiresAt: new Date(now + productViewDays() * DAY_MS),
          })
        : null,
    ]);
    return true;
  } catch (err) {
    console.error('[engagement] Not counted:', (err as Error).message);
    return false;
  }
};

/** Analytics consent withdrawn: the account's browsing history goes. Its orders and wishlist stay its own. */
export const forgetBrowsing = async (userId: string) => {
  if (mongoose.isValidObjectId(userId)) await ProductInteraction.deleteMany({ user: userId });
};
