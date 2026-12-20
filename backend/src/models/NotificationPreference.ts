import type { ChannelPreferences, NotificationChannel, NotificationPreferenceCategory, UserRole } from '@shopsphere/shared';
import mongoose from 'mongoose';

// What one account wants to be told about, and how (services/notificationPreferences.ts,
// docs/NOTIFICATION_PREFERENCES.md). One document per account, made at the first change.
//
// Only what the person chose is stored. What is missing has the default below, so accounts from before this
// feature, and categories added later, need no migration.

interface Category {
  /** Who has it on their settings page. */
  roles: readonly UserRole[];
  defaults: ChannelPreferences;
}

const BOTH = { inApp: true, email: true };
const SITE_ONLY = { inApp: true, email: false };
const SHOPPERS = ['customer', 'seller'] as const; // sellers shop with the same account
const SELLERS = ['seller'] as const;

export const PREFERENCE_CATEGORIES: Record<NotificationPreferenceCategory, Category> = {
  orderUpdates: { roles: SHOPPERS, defaults: BOTH },
  paymentUpdates: { roles: SHOPPERS, defaults: BOTH },
  priceDropAlerts: { roles: SHOPPERS, defaults: BOTH },
  backInStockAlerts: { roles: SHOPPERS, defaults: BOTH },
  wishlistUpdates: { roles: SHOPPERS, defaults: SITE_ONLY },
  // Only customer accounts message shops and ask questions.
  messages: { roles: ['customer'], defaults: SITE_ONLY },
  // Advertising is only for those who ask for it.
  promotionalOffers: { roles: SHOPPERS, defaults: { inApp: false, email: false } },
  // Friends they invited, and the coupons both get (docs/REFERRALS.md).
  referralUpdates: { roles: SHOPPERS, defaults: BOTH },
  // Some security messages are sent whatever is chosen: MANDATORY_SECURITY_EVENTS.
  securityAlerts: { roles: SHOPPERS, defaults: BOTH },
  accountUpdates: { roles: SHOPPERS, defaults: BOTH },
  sellerOrders: { roles: SELLERS, defaults: BOTH },
  sellerInventory: { roles: SELLERS, defaults: BOTH },
  sellerProducts: { roles: SELLERS, defaults: BOTH },
  sellerCustomers: { roles: SELLERS, defaults: SITE_ONLY },
  sellerSales: { roles: SELLERS, defaults: SITE_ONLY },
};
export const PREFERENCE_KEYS = Object.keys(PREFERENCE_CATEGORIES) as NotificationPreferenceCategory[];
export const CHANNELS = ['inApp', 'email'] as const satisfies NotificationChannel[];

const channels = () => ({ type: new mongoose.Schema({ inApp: Boolean, email: Boolean }, { _id: false }), default: undefined });

const notificationPreferenceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, immutable: true },
    preferences: {
      type: new mongoose.Schema(Object.fromEntries(PREFERENCE_KEYS.map((k) => [k, channels()])), { _id: false }),
      default: undefined,
    },
  },
  { timestamps: true },
);

export default mongoose.model('NotificationPreference', notificationPreferenceSchema);
