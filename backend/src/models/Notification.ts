import type { NotificationCategory, NotificationType } from '@shopsphere/shared';
import mongoose from 'mongoose';

// One message in the inbox of one account (services/notifications.ts, docs/NOTIFICATIONS.md).
//
// `key` names the event, e.g. "order:<id>:placed". It is unique per account: an event that is reported
// twice, also at the same moment, is one notification. That is why a deleted one stays for a while with
// `deletedAt`: otherwise a late second report would bring it back.

/** Which filter each type belongs to. */
export const NOTIFICATION_TYPES: Record<NotificationType, NotificationCategory> = {
  order_placed: 'orders',
  new_order: 'orders',
  order_confirmed: 'orders',
  order_processing: 'orders',
  order_packed: 'orders',
  order_shipped: 'orders',
  order_out_for_delivery: 'orders',
  order_delivery_failed: 'orders',
  order_delivered: 'orders',
  order_cancelled: 'orders',
  cancel_requested: 'orders',
  cancel_approved: 'orders',
  cancel_declined: 'orders',
  cod_verification_required: 'orders',
  cod_confirmation_requested: 'orders',
  cod_order_approved: 'orders',
  cod_order_rejected: 'orders',
  cod_risk_alert: 'orders',
  return_requested: 'orders',
  return_approved: 'orders',
  return_rejected: 'orders',
  return_completed: 'orders',
  payment_received: 'payments',
  payment_refunded: 'payments',
  shop_approved: 'products',
  shop_rejected: 'products',
  product_updated: 'products',
  product_on_sale: 'products',
  product_off_sale: 'products',
  product_deleted: 'products',
  listing_approved: 'products',
  listing_rejected: 'products',
  listing_changes_requested: 'products',
  listing_in_review: 'products',
  listing_checking: 'products',
  listing_suspended: 'products',
  moderation_alert: 'products',
  low_stock: 'products',
  out_of_stock: 'products',
  back_in_stock: 'products',
  price_drop: 'products',
  saved_low_stock: 'products',
  profile_updated: 'account',
  email_verified: 'account',
  security_alert: 'account',
  data_export: 'account',
  welcome: 'marketplace',
  seller_applied: 'marketplace',
  contact_inquiry: 'marketplace',
  chat_flag: 'system',
  new_review: 'marketplace',
  new_follower: 'marketplace',
  new_question: 'marketplace',
  question_answered: 'marketplace',
  new_message: 'marketplace',
  referral_invited: 'promotions',
  referral_joined: 'promotions',
  referral_reward: 'promotions',
  referral_welcome: 'promotions',
  coupon_expiring: 'promotions',
  promotion: 'promotions',
  system_update: 'system',
};

export const NOTIFICATION_CATEGORIES = ['orders', 'payments', 'products', 'account', 'marketplace', 'promotions', 'system'] as const satisfies NotificationCategory[];

const KEEP_DELETED_DAYS = 90;

const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    key: { type: String, required: true, immutable: true },
    type: { type: String, enum: Object.keys(NOTIFICATION_TYPES) as NotificationType[], required: true },
    category: { type: String, enum: NOTIFICATION_CATEGORIES, required: true },
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 400 },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: { type: String },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    // Stock alerts: what the product was called and how many were left at that moment.
    productTitle: { type: String, maxlength: 200 },
    stockQuantity: { type: Number, min: 0 },
    // Price drops: what it cost and costs, at that moment (docs/CUSTOMER_ALERTS.md).
    previousPrice: { type: Number, min: 0 },
    currentPrice: { type: Number, min: 0 },
    discountPercentage: { type: Number, min: 0, max: 100 },
    // A page of this site. Always written by the server, never taken from a request.
    link: { type: String, match: /^\/(?!\/)/ },
    // Order notifications: what the page shows besides the text (status, tracking, reason).
    details: {
      type: new mongoose.Schema(
        {
          status: { type: String, maxlength: 40 },
          previousStatus: { type: String, maxlength: 40 },
          courier: { type: String, maxlength: 80 },
          trackingNumber: { type: String, maxlength: 80 },
          reason: { type: String, maxlength: 300 },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // null: not read yet.
    readAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, key: 1 }, { unique: true });
notificationSchema.index({ user: 1, deletedAt: 1, createdAt: -1 });
notificationSchema.index({ user: 1, deletedAt: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ user: 1, deletedAt: 1, category: 1, createdAt: -1 });
// A seller's stock alerts (services/inventoryAlerts.ts).
notificationSchema.index({ user: 1, deletedAt: 1, type: 1, createdAt: -1 });
// The database removes them by itself. Those that weren't deleted (null) stay.
notificationSchema.index({ deletedAt: 1 }, { expireAfterSeconds: KEEP_DELETED_DAYS * 24 * 60 * 60 });

export default mongoose.model('Notification', notificationSchema);
