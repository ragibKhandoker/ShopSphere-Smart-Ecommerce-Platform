import Product, { ORDERABLE } from '../models/Product.js';
import StockNotification from '../models/StockNotification.ts';
import type { EmailData, EmailTemplate } from '../views/emails/index.ts';

// What else has to happen when a queued email is sent or given up. Called by the queue itself
// (services/emailService.ts), so it is the same in the API server and in the separate email worker.
// Only models in here: the services that queue these emails import emailService.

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

const HOOKS: { [T in EmailTemplate]?: EmailHook<T> } = { backInStock };

export const hookFor = (template: string) =>
  (Object.hasOwn(HOOKS, template) ? HOOKS[template as EmailTemplate] : undefined) as EmailHook<EmailTemplate> | undefined;
