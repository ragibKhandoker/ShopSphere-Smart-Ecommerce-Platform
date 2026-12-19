// Price-drop and low-stock alerts for what customers saved (docs/CUSTOMER_ALERTS.md), the settings for them,
// and the copy of the cart the server keeps to know who to tell.
import type { ApiOk, IsoDate } from './common.ts';

/** A product got cheaper since it was saved, and still is. */
export interface PriceDrop {
  previousPrice: number;
  /** How much cheaper it is now, with two decimals at most: 11.76. */
  discountPercentage: number;
  at: IsoDate;
}

/** Which alerts an account gets about its cart and wishlist, and how. The last two are independent of each other. */
export interface NotificationPreferences {
  priceDrop: boolean;
  lowStock: boolean;
  /** On the site: the bell and the notifications page. */
  inApp: boolean;
  email: boolean;
}

/** GET /users/notification-preferences */
export type NotificationPreferencesResponse = ApiOk<{ preferences: NotificationPreferences }>;

/** PUT /users/notification-preferences. Only what is sent changes. */
export type UpdateNotificationPreferencesRequest = Partial<NotificationPreferences>;
export type UpdateNotificationPreferencesResponse = ApiOk<{ message: string; preferences: NotificationPreferences }>;

/** One line of the account's cart, with the product as it is now. */
export interface SavedCartItem {
  productId: string;
  quantity: number;
  addedAt: IsoDate;
  title: string;
  brand: string;
  image: string;
  price: number;
}

/** GET /cart: the signed-in account's cart. */
export type CartResponse = ApiOk<{ items: SavedCartItem[] }>;

/** PUT /cart: the whole cart as it is now; an empty list empties it. Products that don't exist are left out. */
export interface SaveCartRequest {
  items: { productId: string; quantity: number }[];
}
export type SaveCartResponse = CartResponse;
