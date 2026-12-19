import Cart from '../models/Cart.ts';
import Product, { DEFAULT_LOW_STOCK, ORDERABLE } from '../models/Product.js';
import StockNotification from '../models/StockNotification.ts';
import User from '../models/User.js';
import Wishlist from '../models/Wishlist.ts';
import type { EmailData, EmailTemplate } from '../views/emails/index.ts';
import { currentPrices } from './campaignPricing.ts';
import { preferencesOf } from './notificationPreferences.ts';

// What else has to happen when a queued email is sent or given up. Called by the queue itself
// (services/emailService.ts), so it is the same in the API server and in the separate email worker.
// Only models in here, and services that don't send emails: those that queue these emails import emailService.

interface EmailHook<T extends EmailTemplate> {
  /** Right before sending. false: there is no reason for this email any more, so it is dropped. */
  stillNeeded: (data: EmailData<T>) => Promise<boolean>;
  /** The mail server accepted it. */
  sent: (data: EmailData<T>) => Promise<unknown>;
  /** Given up, after all its tries. */
  failed: (data: EmailData<T>, reason: string) => Promise<unknown>;
}

// "Back in stock" (docs/STOCK_NOTIFICATIONS.md): a subscription is notified only once its email is delivered.
const backInStock: EmailHook<'backInStock'> = {
  stillNeeded: async ({ subscription, round, productId }) => {
    const sub = await StockNotification.findOne({ _id: subscription, status: 'pending' }).select('round queuedAt').lean();
    // Cancelled, already notified, or a newer email about it is on its way (an admin sent an old one again).
    if (!sub || (sub.queuedAt && sub.round !== round)) return false;
    if (await Product.exists({ _id: productId, ...ORDERABLE, stock: { $gt: 0 } })) return true;
    // Sold out again before its turn came: it waits for the next restock instead.
    await StockNotification.updateOne(
      { _id: subscription, status: 'pending', round },
      { $set: { queuedAt: null, failedAt: null, lastError: '' }, $inc: { round: 1 } },
    );
    return false;
  },
  sent: ({ subscription }) => {
    const at = new Date();
    return StockNotification.updateOne(
      { _id: subscription, status: 'pending' },
      { $set: { status: 'notified', notifiedAt: at, closedAt: at, failedAt: null, lastError: '' } },
    );
  },
  // Still pending: the customer wasn't told. The next restock queues a new email; an admin can also send
  // this one again from the email log.
  failed: ({ subscription, round }, reason) =>
    StockNotification.updateOne(
      { _id: subscription, status: 'pending', round },
      { $set: { queuedAt: null, failedAt: new Date(), lastError: reason.slice(0, 300) }, $inc: { round: 1 } },
    ),
};

// A seller's stock alert (docs/INVENTORY_ALERTS.md): only while the product is still as low as the email says.
// The notification on the site stays either way.
const stockAlert: EmailHook<'stockAlert'> = {
  stillNeeded: async ({ productId, round }) => Boolean(await Product.exists({ _id: productId, 'inventoryAlert.round': round })),
  sent: async () => {},
  failed: async () => {},
};

// Price drops and low stock of saved products (docs/CUSTOMER_ALERTS.md): an email can wait for its turn, so it is
// only sent if it is still true, the product is still saved, and the customer still wants it.
const savedProductOf = async (userId: string, productId: string, about: 'priceDrop' | 'lowStock') => {
  const [user, wished, inCart] = await Promise.all([
    User.findOne({ _id: userId, isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null }).select('+notificationPreferences').lean(),
    Wishlist.exists({ userId, 'items.productId': productId }),
    Cart.exists({ userId, 'items.productId': productId }),
  ]);
  const wants = preferencesOf((user as { notificationPreferences?: Record<string, boolean> } | null)?.notificationPreferences);
  if (!user || !wants.email || !wants[about] || !(wished || inCart)) return null;
  return Product.findOne({ _id: productId, ...ORDERABLE, stock: { $gt: 0 } }).select('price stock lowStockThreshold').lean();
};

const priceDrop: EmailHook<'priceDrop'> = {
  stillNeeded: async ({ userId, productId, currentPrice }) => {
    const product = await savedProductOf(userId, productId, 'priceDrop');
    // The price in the email must be the price in the shop. A lower one since then has its own email.
    return Boolean(product) && (await currentPrices([product as never])).get(productId)?.price === currentPrice;
  },
  sent: async () => {},
  failed: async () => {},
};

const savedLowStock: EmailHook<'savedLowStock'> = {
  stillNeeded: async ({ userId, productId }) => {
    const product = await savedProductOf(userId, productId, 'lowStock');
    return Boolean(product) && product!.stock <= (product!.lowStockThreshold ?? DEFAULT_LOW_STOCK);
  },
  sent: async () => {},
  failed: async () => {},
};

const HOOKS: { [T in EmailTemplate]?: EmailHook<T> } = { backInStock, stockAlert, priceDrop, savedLowStock };

export const hookFor = (template: string) =>
  (Object.hasOwn(HOOKS, template) ? HOOKS[template as EmailTemplate] : undefined) as EmailHook<EmailTemplate> | undefined;
