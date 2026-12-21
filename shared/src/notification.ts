// /api/notifications
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';

export type NotificationCategory = 'orders' | 'payments' | 'products' | 'account' | 'marketplace' | 'promotions' | 'system';

/** What happened. Only things that really happen in the shop have a type. */
export type NotificationType =
  // orders
  | 'order_placed'
  | 'new_order'
  | 'order_confirmed'
  | 'order_processing'
  | 'order_packed'
  | 'order_shipped'
  | 'order_out_for_delivery'
  | 'order_delivery_failed'
  | 'order_delivered'
  | 'order_cancelled'
  | 'cancel_requested'
  | 'cancel_approved'
  | 'cancel_declined'
  // returns (docs/RETURNS.md)
  | 'return_requested'
  | 'return_approved'
  | 'return_rejected'
  | 'return_completed'
  // payments
  | 'payment_received'
  | 'payment_refunded'
  // products
  | 'shop_approved'
  | 'shop_rejected'
  | 'product_updated'
  | 'product_on_sale'
  | 'product_off_sale'
  | 'product_deleted'
  | 'low_stock'
  | 'out_of_stock'
  // a product the customer asked to hear about (POST /stock-notifications/subscribe)
  | 'back_in_stock'
  // a product in the customer's cart or wishlist (docs/CUSTOMER_ALERTS.md)
  | 'price_drop'
  | 'saved_low_stock'
  // account
  | 'profile_updated'
  | 'email_verified'
  | 'security_alert'
  | 'data_export'
  // marketplace
  | 'welcome'
  // admins: somebody applied to sell
  | 'seller_applied'
  | 'new_review'
  | 'new_follower'
  // product Q&A: a question for the seller (or ShopSphere), an answer for the customer
  | 'new_question'
  | 'question_answered'
  // chat: the first unread message of a conversation
  | 'new_message'
  // refer a friend (docs/REFERRALS.md): the first three for the customer who invites
  | 'referral_invited'
  | 'referral_joined'
  | 'referral_reward'
  | 'referral_welcome'
  | 'coupon_expiring'
  // announcements from the ShopSphere team (POST /admin/announcements)
  | 'promotion'
  | 'system_update';

/** What an order notification is about, for the page to show. Each field only when it is known. */
export interface NotificationDetails {
  /** The order's or the package's status after the event, e.g. "shipped". */
  status?: string;
  previousStatus?: string;
  courier?: string;
  trackingNumber?: string;
  /** Why it was cancelled, or why a cancellation request was declined. */
  reason?: string;
}

export interface Notification {
  id: string;
  type: NotificationType;
  category: NotificationCategory;
  title: string;
  message: string;
  isRead: boolean;
  readAt: IsoDate | null;
  createdAt: IsoDate;
  order: { id: string; orderNumber: string } | null;
  productId: string | null;
  /** The page it is about, e.g. "/my-orders/…". null when there is none. */
  link: string | null;
  /** The product or order was deleted since: `link` is null. */
  gone: boolean;
  /** Order notifications: status, tracking, reason. null for the others. */
  details: NotificationDetails | null;
  /** price_drop only: what it cost and costs, at that moment. */
  priceDrop: { previousPrice: number; currentPrice: number; discountPercentage: number } | null;
  /** Stock alerts: how many were left at that moment. null for the others. */
  stockQuantity: number | null;
}

export type NotificationStatus = 'all' | 'unread' | 'read';

/**
 * Query of GET /notifications. `search` looks in the title, the message and the order's id and number.
 * `from` and `to` are days (YYYY-MM-DD, Bangladesh time), both included.
 */
export interface NotificationQuery extends PageOptions {
  status?: NotificationStatus;
  category?: NotificationCategory | 'all';
  search?: string;
  sort?: 'newest' | 'oldest';
  from?: string;
  to?: string;
}

/** GET /notifications */
export type NotificationListResponse = PaginatedResponse<'notifications', Notification>;

/** GET /notifications/unread-count. `latest`: the newest one, read or not, to announce what just came in. */
export type UnreadNotificationsResponse = ApiOk<{ unread: number; latest: Notification | null }>;

export interface NotificationStats {
  total: number;
  unread: number;
  read: number;
  /** Since midnight in Bangladesh. */
  today: number;
  byCategory: Record<NotificationCategory, number>;
}

/** GET /notifications/stats */
export type NotificationStatsResponse = ApiOk<{ stats: NotificationStats }>;

/** PATCH /notifications/:id/read and /notifications/:id/unread. `unread`: how many are left, as below. */
export type UpdateNotificationResponse = ApiOk<{ notification: Notification; unread: number }>;

/** PATCH /notifications/mark-all-read */
export type MarkAllNotificationsResponse = ApiOk<{ message: string; updated: number; unread: number }>;

/** DELETE /notifications/:id */
export type DeleteNotificationResponse = ApiOk<{ message: string; unread: number }>;

/** DELETE /notifications/clear-all */
export type ClearNotificationsResponse = ApiOk<{ message: string; deleted: number; unread: number }>;

// ---------- Announcements: /admin/announcements (admins only) ----------

/** Who gets an announcement. Deactivated accounts never do. */
export type AnnouncementAudience = 'everyone' | 'customers' | 'sellers';
export type AnnouncementCategory = Extract<NotificationCategory, 'promotions' | 'system'>;

/** POST /admin/announcements. `link`: a page of this site, e.g. "/shop" or "/category/phones". */
export interface CreateAnnouncementRequest {
  category: AnnouncementCategory;
  audience: AnnouncementAudience;
  title: string;
  message: string;
  link?: string;
  /** Also by email, to those whose settings allow it: offers only to accounts that asked for them. Default: false. */
  email?: boolean;
}

export interface Announcement {
  id: string;
  category: AnnouncementCategory;
  audience: AnnouncementAudience;
  title: string;
  message: string;
  link: string | null;
  /** How many accounts got it on the site. */
  recipients: number;
  /** How many were sent it by email. */
  emails: number;
  sentBy: string;
  createdAt: IsoDate;
}

/** POST /admin/announcements */
export type CreateAnnouncementResponse = ApiOk<{ message: string; announcement: Announcement }>;

/** GET /admin/announcements?page=&limit= */
export type AnnouncementListResponse = PaginatedResponse<'announcements', Announcement>;

// ---------- Live, over Socket.IO (/socket.io) ----------
// The browser connects with `auth: { token: <access token> }` and only listens: it sends nothing.
// A refused connection's error message is the reason: NO_TOKEN, TOKEN_EXPIRED, TOKEN_INVALID (renew the token
// and connect again), SESSION_REVOKED, ACCOUNT_DISABLED, USER_NOT_FOUND (signed out), SERVER_ERROR.

/** `notification:new`: one was just saved for this account. `unread` already counts it. */
export interface NotificationNewEvent {
  notification: Notification;
  unread: number;
}

/** `notification:count`: some were read, unread or deleted, maybe in another tab. */
export interface NotificationCountEvent {
  unread: number;
}

/** What the server sends, by event name. */
export interface NotificationServerEvents {
  'notification:new': (event: NotificationNewEvent) => void;
  'notification:count': (event: NotificationCountEvent) => void;
}
