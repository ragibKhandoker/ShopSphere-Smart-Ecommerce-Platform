// What an account wants to be told about, and how (docs/NOTIFICATION_PREFERENCES.md).
// /api/v1/notifications/preferences: always the signed-in account's own.
import type { ApiOk } from './common.ts';

/** On the site (the bell and the notifications page) and by email. Neither ever changes the other. */
export interface ChannelPreferences {
  inApp: boolean;
  email: boolean;
}
export type NotificationChannel = keyof ChannelPreferences;

export type NotificationPreferenceCategory =
  // what people hear about as shoppers
  | 'orderUpdates'
  | 'paymentUpdates'
  | 'priceDropAlerts'
  | 'backInStockAlerts'
  | 'wishlistUpdates'
  | 'messages'
  | 'promotionalOffers'
  | 'referralUpdates'
  | 'securityAlerts'
  | 'accountUpdates'
  // what sellers hear about their shop
  | 'sellerOrders'
  | 'sellerInventory'
  | 'sellerProducts'
  | 'sellerCustomers'
  | 'sellerSales';

/** Only the categories of the account's role: customers have no seller ones. */
export type NotificationPreferences = Partial<Record<NotificationPreferenceCategory, ChannelPreferences>>;

/** GET /notifications/preferences */
export type NotificationPreferencesResponse = ApiOk<{ preferences: NotificationPreferences }>;

/** PATCH /notifications/preferences. Only what is sent changes: { orderUpdates: { email: false } } leaves the rest alone. */
export type UpdateNotificationPreferencesRequest = Partial<Record<NotificationPreferenceCategory, Partial<ChannelPreferences>>>;
export type UpdateNotificationPreferencesResponse = ApiOk<{ message: string; preferences: NotificationPreferences }>;
