// "Notify me when available" (docs/STOCK_NOTIFICATIONS.md): one email when an out-of-stock product can be
// bought again. For signed-in customers and for guests.
import type { ApiOk, IsoDate, PageOptions, PaginationMeta } from './common.ts';
import type { WishlistItemStatus } from './wishlist.ts';

/** pending: waiting for stock. notified: the email was delivered. cancelled: by the customer, or the product was deleted. */
export type StockNotificationStatus = 'pending' | 'notified' | 'cancelled';

/** The product as it is now. `id` and `price` are null when it was deleted or taken off sale. */
export interface StockNotificationProduct {
  id: string | null;
  title: string;
  brand: string;
  image: string;
  price: number | null;
  status: WishlistItemStatus;
}

/** One subscription of the signed-in account. */
export interface StockNotification {
  id: string;
  product: StockNotificationProduct;
  status: StockNotificationStatus;
  /** When they asked for it. */
  createdAt: IsoDate;
  notifiedAt: IsoDate | null;
}

/** POST /stock-notifications/subscribe. `email` is for guests; a signed-in customer's comes from their account. */
export interface SubscribeStockRequest {
  productId: string;
  email?: string;
}

/**
 * Guests always get the same answer, whether the address was on the list or not: it must not tell a stranger
 * what somebody else is waiting for. `alreadySubscribed` is only ever true for a signed-in customer.
 * `alertsOff`: these alerts are switched off in their settings, on the site and by email.
 */
export type SubscribeStockResponse = ApiOk<{ message: string; alreadySubscribed: boolean; alertsOff: boolean }>;

/** GET /stock-notifications/my-subscriptions. Newest first. */
export type MyStockNotificationsQuery = PageOptions;
export type MyStockNotificationsResponse = ApiOk<PaginationMeta & { subscriptions: StockNotification[] }>;

/** DELETE /stock-notifications/:id: cancels one that is still waiting. */
export type CancelStockNotificationResponse = ApiOk<{ message: string; subscription: StockNotification }>;
