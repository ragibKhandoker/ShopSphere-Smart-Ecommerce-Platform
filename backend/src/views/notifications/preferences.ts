import type { NotificationPreferenceCategory, NotificationType } from '@shopsphere/shared';
import type { Notice } from './index.ts';

// Which setting decides about a notification (docs/NOTIFICATION_PREFERENCES.md). null: always delivered.
// Some types go to more than one kind of reader; those notices name their setting themselves (`preference`).

const OF_TYPE: Record<NotificationType, NotificationPreferenceCategory | null> = {
  order_placed: 'orderUpdates',
  new_order: 'sellerOrders',
  order_confirmed: 'orderUpdates',
  order_processing: 'orderUpdates',
  order_packed: 'orderUpdates',
  order_shipped: 'orderUpdates',
  order_out_for_delivery: 'orderUpdates',
  order_delivery_failed: 'orderUpdates',
  order_delivered: 'orderUpdates',
  order_cancelled: 'orderUpdates',
  cancel_requested: 'orderUpdates',
  cancel_approved: 'orderUpdates',
  cancel_declined: 'orderUpdates',
  // The order waits for the customer, or ended: always delivered. Admin alerts are their work: always delivered.
  cod_verification_required: null,
  cod_confirmation_requested: null,
  cod_order_approved: 'orderUpdates',
  cod_order_rejected: null,
  cod_risk_alert: null,
  return_requested: 'orderUpdates',
  return_approved: 'orderUpdates',
  return_rejected: 'orderUpdates',
  return_completed: 'orderUpdates',
  payment_received: 'paymentUpdates',
  payment_refunded: 'paymentUpdates',
  // Whether the shop may sell at all: every seller has to know.
  shop_approved: null,
  shop_rejected: null,
  product_updated: 'sellerProducts',
  product_on_sale: 'sellerProducts',
  product_off_sale: 'sellerProducts',
  product_deleted: 'sellerProducts',
  listing_approved: 'sellerProducts',
  listing_in_review: 'sellerProducts',
  listing_checking: 'sellerProducts',
  listing_suspended: null,
  moderation_alert: null,
  // The listing can't sell until the seller acts: always delivered.
  listing_rejected: null,
  listing_changes_requested: null,
  low_stock: 'sellerInventory',
  out_of_stock: 'sellerInventory',
  back_in_stock: 'backInStockAlerts',
  price_drop: 'priceDropAlerts',
  saved_low_stock: 'wishlistUpdates',
  profile_updated: 'accountUpdates',
  email_verified: 'accountUpdates',
  security_alert: 'securityAlerts',
  // They asked for the copy and are waiting for it.
  data_export: null,
  welcome: 'accountUpdates',
  // Admins' work: always delivered.
  seller_applied: null,
  contact_inquiry: null,
  chat_flag: null,
  new_review: 'sellerCustomers',
  new_follower: 'sellerCustomers',
  new_question: 'sellerCustomers',
  question_answered: 'messages',
  new_message: 'messages',
  referral_invited: 'referralUpdates',
  referral_joined: 'referralUpdates',
  referral_reward: 'referralUpdates',
  referral_welcome: 'referralUpdates',
  coupon_expiring: 'referralUpdates',
  promotion: 'promotionalOffers',
  system_update: 'accountUpdates',
};

export const preferenceOfNotice = (notice: Notice) => (notice.preference !== undefined ? notice.preference : OF_TYPE[notice.type]);
