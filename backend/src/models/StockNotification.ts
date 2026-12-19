import type { StockNotificationStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

// Someone who wants an email when a product is back in stock (docs/STOCK_NOTIFICATIONS.md).
//
//   pending   -> the product is available again -> its email is queued (queuedAt)
//             -> delivered -> notified
//             -> given up  -> still pending, with failedAt: the next restock tries again
//   pending   -> cancelled (by the customer, or the product was deleted)
//
// `round` counts the emails queued for it. It is part of the email's unique key, so one restock queues one
// email, however many requests and servers see it at the same moment.

export const STOCK_NOTIFICATION_STATUSES = ['pending', 'notified', 'cancelled'] as const satisfies StockNotificationStatus[];

/** Notified and cancelled ones are deleted after this: guests' addresses aren't kept for longer than needed. */
const KEEP_CLOSED_DAYS = 180;

const stockNotificationSchema = new mongoose.Schema(
  {
    /** null: a guest. No account is made for them. */
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, immutable: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254, immutable: true },
    status: { type: String, enum: STOCK_NOTIFICATION_STATUSES, default: 'pending' },
    notifiedAt: { type: Date, default: null },
    /** Kept, so the customer's list still says what it was about after the product is deleted. */
    productTitle: { type: String, required: true },
    productImage: { type: String, default: '' },

    // ---------- Delivery ----------
    round: { type: Number, default: 1 },
    /** Its email is in the queue. */
    queuedAt: { type: Date, default: null },
    /** The last email was given up. */
    failedAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 300 },
    /** When it became notified or cancelled. */
    closedAt: { type: Date },
  },
  { timestamps: true },
);

// One waiting subscription per product and address. Past ones don't count: people can subscribe again.
stockNotificationSchema.index({ product: 1, email: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
// Who to tell about a product; and the regular check for products that came back.
stockNotificationSchema.index({ product: 1, status: 1, queuedAt: 1, _id: 1 });
stockNotificationSchema.index({ status: 1, queuedAt: 1, failedAt: 1, product: 1 });
// The customer's own list; how many products an address is waiting for.
stockNotificationSchema.index({ user: 1, createdAt: -1 });
stockNotificationSchema.index({ email: 1, status: 1 });
stockNotificationSchema.index({ closedAt: 1 }, { expireAfterSeconds: KEEP_CLOSED_DAYS * 24 * 60 * 60 });

export default mongoose.model('StockNotification', stockNotificationSchema);
