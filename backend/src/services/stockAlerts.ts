import type { InventoryAlertStatus } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Product, { DEFAULT_LOW_STOCK } from '../models/Product.js';
import User from '../models/User.js';
import { stockNotice } from '../views/notifications/index.ts';
import { queueEmail } from './emailService.ts';
import { notify } from './notifications.ts';

// Tells sellers when a product runs low or sells out (docs/INVENTORY_ALERTS.md).
//
//   checkStockAlerts()     compares a product's stock with its remembered state, and tells the seller when it
//                          became low_stock or sold_out. Called after everything that changes stock
//   sweepStockAlerts()     every few minutes: finds what changed without anybody calling it (a change made in
//                          the database, a crash in between)
//   baselineStockAlerts()  at start: products from before this feature get their state, without an alert
//
// The state is compared and changed in one database step, so of many orders at the same moment one makes the
// alert. `inventoryAlert.due` stays set until the seller was told: a crash in between loses nothing, and the
// round in the keys keeps a second try from telling them twice.

type Id = mongoose.Types.ObjectId;

// ---------- The state, worked out by the database ----------

const STOCK = { $ifNull: ['$stock', 0] };
/** Its own limit. */
export const LOW_LIMIT = { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] };
const SOLD_OUT = { $lte: [STOCK, 0] };
/** Something is left, but not more than the limit. */
export const IS_LOW = { $and: [{ $gt: [STOCK, 0] }, { $lte: [STOCK, LOW_LIMIT] }] };

const LEVEL = { $cond: [SOLD_OUT, 'sold_out', { $cond: [IS_LOW, 'low_stock', 'normal'] }] };
const CHANGED = { $ne: [LEVEL, { $ifNull: ['$inventoryAlertStatus', 'normal'] }] };

/** Drafts and archived products aren't sold: nobody has to restock them. Looked at again once published. */
export const ON_SALE = { status: { $nin: ['draft', 'archived'] } };

/** The same as LEVEL, for a product that is loaded already. */
export const stockLevel = ({ stock, lowStockThreshold }: { stock?: number | null; lowStockThreshold?: number | null }): InventoryAlertStatus =>
  (stock ?? 0) <= 0 ? 'sold_out' : (stock ?? 0) <= (lowStockThreshold ?? DEFAULT_LOW_STOCK) ? 'low_stock' : 'normal';

// ---------- Telling the seller ----------

interface Due {
  _id: Id;
  title: string;
  image?: string;
  sku?: string;
  seller?: Id;
  lowStockThreshold?: number;
  inventoryAlert: { round: number; stock: number };
}

/** STOCK_ALERT_EMAILS=off: only the notification on the site. */
const emailsOn = () => process.env.STOCK_ALERT_EMAILS !== 'off';

const tell = async (id: Id | string) => {
  const product = (await Product.findOne({ _id: id, 'inventoryAlert.due': true })
    .select('title image sku seller lowStockThreshold +inventoryAlert')
    .lean()) as unknown as Due | null;
  if (!product) return false;
  const { round, stock } = product.inventoryAlert;
  const productId = String(product._id);
  const key = `stock:${productId}:${round}`;

  const person = (await User.findOne({ _id: product.seller, role: 'seller' }).select('name email').lean()) as { name: string; email: string } | null;
  if (person) {
    const told = await notify(product.seller, key, stockNotice({ id: productId, title: product.title }, stock));
    const mailed =
      !emailsOn() ||
      (await queueEmail({
        key,
        to: person.email,
        user: product.seller,
        template: 'stockAlert',
        data: {
          name: person.name,
          productId,
          title: product.title,
          image: product.image ?? '',
          sku: product.sku ?? '',
          stock,
          threshold: product.lowStockThreshold ?? DEFAULT_LOW_STOCK,
          round,
        },
        bulk: true,
      }));
    if (!told || !mailed) return false; // logged; the next sweep tries again
  }
  // Only this alert: if the stock changed again meanwhile, the newer one is still due.
  await Product.updateOne({ _id: product._id, 'inventoryAlert.round': round }, { $set: { 'inventoryAlert.due': false } }, { timestamps: false });
  return Boolean(person);
};

/** Takes over the state of one product, if it changed. Of several calls at once only one gets true. */
const changeState = async (id: Id | string) => {
  const { modifiedCount } = await Product.updateOne(
    { _id: id, ...ON_SALE, $expr: CHANGED },
    [
      {
        $set: {
          inventoryAlertStatus: LEVEL,
          inventoryAlert: {
            round: { $add: [{ $ifNull: ['$inventoryAlert.round', 0] }, 1] },
            // Back to normal is no news, and ShopSphere's own products have no seller.
            due: { $and: [{ $ne: [LEVEL, 'normal'] }, { $gt: ['$seller', null] }] },
            stock: STOCK,
            at: '$$NOW',
          },
        },
      },
    ],
    // "Last updated" is about the seller's and the customers' changes, not about this.
    { updatePipeline: true, timestamps: false },
  );
  return modifiedCount > 0;
};

/**
 * The stock (or the limit) of these products may have changed. Never throws, and whoever changed it doesn't
 * wait for it: call it without `await`, after the change is saved.
 */
export const checkStockAlerts = async (productIds: readonly (Id | string)[]) => {
  for (const id of new Set(productIds.map(String))) {
    try {
      if (await changeState(id)) await tell(id);
    } catch (err) {
      console.error(`[stock] alert for product ${id} not made yet:`, (err as Error).message);
    }
  }
};

// ---------- Nothing is missed ----------

const SWEEP_MAX = 500;

/** Whatever checkStockAlerts() missed or couldn't finish. */
export const sweepStockAlerts = async () => {
  const [changed, due] = await Promise.all([
    Product.find({ ...ON_SALE, $expr: CHANGED }).select('_id').limit(SWEEP_MAX).lean(),
    Product.find({ 'inventoryAlert.due': true }).select('_id').limit(SWEEP_MAX).lean(),
  ]);
  await checkStockAlerts(changed.map((p) => p._id as Id));
  for (const { _id } of due) await tell(_id as Id);
  return changed.length + due.length;
};

const SWEEP_EVERY_MS = 5 * 60_000;
let sweptAt = 0;

/** For a timer that runs more often than the sweep has to. Never throws. */
export const sweepStockAlertsNowAndThen = async () => {
  if (Date.now() - sweptAt < SWEEP_EVERY_MS) return;
  sweptAt = Date.now();
  await sweepStockAlerts().catch((err: Error) => console.error('[stock] alerts not swept:', err.message));
};

/**
 * Products saved before this feature have no state. They get it here without an alert: it isn't news that they
 * are low, and a seller would get one for each at once. The Inventory Alerts page lists them all the same.
 */
export const baselineStockAlerts = async () => {
  const { modifiedCount } = await Product.updateMany({ inventoryAlertStatus: { $exists: false } }, [{ $set: { inventoryAlertStatus: LEVEL } }], {
    updatePipeline: true,
    timestamps: false,
  });
  return modifiedCount;
};
