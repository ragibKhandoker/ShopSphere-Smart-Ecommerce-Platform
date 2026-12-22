import AdminMessage from '../models/AdminMessage.ts';
import Cart from '../models/Cart.ts';
import Product, { DEFAULT_LOW_STOCK, ORDERABLE } from '../models/Product.js';
import Referral from '../models/Referral.ts';
import StockNotification from '../models/StockNotification.ts';
import User from '../models/User.js';
import Wishlist from '../models/Wishlist.ts';
import type { EmailData, EmailTemplate } from '../views/emails/index.ts';
import { moveDelivery } from './adminMessageStatus.ts';
import { currentPrices } from './campaignPricing.ts';
import { wants } from './notificationPreferences.ts';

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
  /** Not sent: its reader switched these emails off after it was queued. */
  unwanted?: (data: EmailData<T>) => Promise<unknown>;
}

/**
 * "Back in stock" for an account that gets no emails about it. Told on the site: done. Not told at all: it keeps
 * waiting, and the next restock asks the settings again.
 */
export const closeWithoutEmail = (subscription: unknown, round: number, told: boolean) => {
  const at = new Date();
  return StockNotification.updateOne(
    { _id: String(subscription), status: 'pending', round },
    told
      ? { $set: { status: 'notified', notifiedAt: at, closedAt: at, queuedAt: null, failedAt: null, lastError: '' } }
      : { $set: { queuedAt: null, failedAt: at, lastError: 'Switched off in the notification settings' }, $inc: { round: 1 } },
  );
};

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
  unwanted: async ({ subscription, round }) => {
    const sub = await StockNotification.findById(subscription).select('user').lean();
    if (sub) await closeWithoutEmail(subscription, round, await wants(sub.user, 'backInStockAlerts', 'inApp'));
  },
};

// A seller's stock alert (docs/INVENTORY_ALERTS.md): only while the product is still as low as the email says.
// The notification on the site stays either way.
const stockAlert: EmailHook<'stockAlert'> = {
  stillNeeded: async ({ productId, round }) => Boolean(await Product.exists({ _id: productId, 'inventoryAlert.round': round })),
  sent: async () => {},
  failed: async () => {},
};

// Price drops and low stock of saved products (docs/CUSTOMER_ALERTS.md): an email can wait for its turn, so it is
// only sent if it is still true and the product is still saved.
const savedProductOf = async (userId: string, productId: string) => {
  const [user, wished, inCart] = await Promise.all([
    User.exists({ _id: userId, isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null }),
    Wishlist.exists({ userId, 'items.productId': productId }),
    Cart.exists({ userId, 'items.productId': productId }),
  ]);
  if (!user || !(wished || inCart)) return null;
  return Product.findOne({ _id: productId, ...ORDERABLE, stock: { $gt: 0 } }).select('price stock lowStockThreshold').lean();
};

const priceDrop: EmailHook<'priceDrop'> = {
  stillNeeded: async ({ userId, productId, currentPrice }) => {
    const product = await savedProductOf(userId, productId);
    // The price in the email must be the price in the shop. A lower one since then has its own email.
    return Boolean(product) && (await currentPrices([product as never])).get(productId)?.price === currentPrice;
  },
  sent: async () => {},
  failed: async () => {},
};

const savedLowStock: EmailHook<'savedLowStock'> = {
  stillNeeded: async ({ userId, productId }) => {
    const product = await savedProductOf(userId, productId);
    return Boolean(product) && product!.stock <= (product!.lowStockThreshold ?? DEFAULT_LOW_STOCK);
  },
  sent: async () => {},
  failed: async () => {},
};

// An invitation (docs/REFERRALS.md): not once the friend has joined or the referral has ended. One that can't
// be delivered ends the referral, so the customer sees it and can invite them again.
const referralInvitation: EmailHook<'referralInvitation'> = {
  stillNeeded: async ({ referral }) => Boolean(await Referral.exists({ _id: referral, referralStatus: 'invited', expiresAt: { $gt: new Date() } })),
  sent: async () => {},
  failed: ({ referral }) =>
    Referral.updateOne(
      { _id: referral, referralStatus: 'invited' },
      { $set: { referralStatus: 'cancelled', cancelReason: 'email_failed', cancelledAt: new Date() }, $unset: { open: 1 } },
    ),
};

// An admin message (docs/ADMIN_MESSAGES.md): each email's outcome is written to its delivery record. "sent" means the
// mail server accepted it; nothing here claims it reached the inbox.
const adminMessage: EmailHook<'adminMessage'> = {
  stillNeeded: async ({ messageId, userId }) => {
    const [message, open] = await Promise.all([
      AdminMessage.exists({ _id: messageId, status: { $ne: 'cancelled' } }),
      User.exists({ _id: userId, isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null }),
    ]);
    if (message && open) return true;
    // Blocked or closed while it waited: not sent, and the record says so.
    await moveDelivery(messageId, userId, 'email', ['queued'], 'skipped', { reason: 'account_closed' });
    return false;
  },
  sent: ({ messageId, userId }) => moveDelivery(messageId, userId, 'email', ['queued'], 'sent', { sentAt: new Date() }),
  failed: ({ messageId, userId }, reason) => moveDelivery(messageId, userId, 'email', ['queued'], 'failed', { reason: 'email_failed', error: reason.slice(0, 300) }),
  unwanted: ({ messageId, userId }) => moveDelivery(messageId, userId, 'email', ['queued'], 'skipped', { reason: 'opted_out' }),
};

const HOOKS: { [T in EmailTemplate]?: EmailHook<T> } = { backInStock, stockAlert, priceDrop, savedLowStock, referralInvitation, adminMessage };

export const hookFor = (template: string) =>
  (Object.hasOwn(HOOKS, template) ? HOOKS[template as EmailTemplate] : undefined) as EmailHook<EmailTemplate> | undefined;
