// The email log: every email ShopSphere queued, and how its delivery went. Admins only, at
// /api/v1/admin/email-logs (docs/EMAIL.md). Codes (sign-up, password reset, two-step) are sent directly and
// never logged here.
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';

/** What the email is about. */
export type EmailType =
  | 'order_received'
  | 'order_confirmed'
  | 'order_shipped'
  | 'order_delivered'
  | 'order_cancelled'
  | 'order_update'
  | 'payment_received'
  | 'refund'
  | 'cancellation_request'
  | 'seller_new_order'
  | 'welcome'
  | 'security'
  | 'account_data'
  | 'account_closure'
  | 'back_in_stock'
  | 'low_stock_alert'
  | 'sold_out_alert'
  | 'price_drop'
  | 'saved_low_stock'
  | 'referral'
  | 'contact'
  // a notification that was also wanted by email: a review, a message, a product change…
  | 'activity'
  | 'promotion'
  | 'announcement';

/**
 * pending: waiting to be sent (also between tries). sending: being sent right now. sent: the mail server
 * accepted it, which doesn't prove it reached the inbox. failed: given up; an admin can send it again.
 */
export type EmailLogStatus = 'pending' | 'sending' | 'sent' | 'failed';

export interface EmailLog {
  id: string;
  type: EmailType;
  status: EmailLogStatus;
  /** The address it was sent to, from the account at the time. */
  recipient: string;
  /** null for emails queued before subjects were kept. */
  subject: string | null;
  orderId: string | null;
  orderNumber: string | null;
  /** Tries so far, of `maxAttempts`. */
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: IsoDate | null;
  /** When it is tried next. Only while pending. */
  nextAttemptAt: IsoDate | null;
  sentAt: IsoDate | null;
  /** The mail server's answer to the last try, with the address masked. */
  lastError: string | null;
  /** How often an admin sent it again. */
  retries: number;
  /** Failed, and its contents are still there. */
  canRetry: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface EmailLogDetail extends EmailLog {
  /** What it was queued for, e.g. "order:<id>:shipped:<part>". Each event is emailed once. */
  event: string;
  retriedAt: IsoDate | null;
}

/** GET /admin/email-logs?status=&type=&search=&page=&limit= */
export interface EmailLogQuery extends PageOptions {
  status?: EmailLogStatus | 'all';
  type?: EmailType | 'all';
  /** An order number, or part of the recipient's address. */
  search?: string;
}

export type EmailLogListResponse = PaginatedResponse<'logs', EmailLog>;

/** GET /admin/email-logs/:id */
export type EmailLogResponse = ApiOk<{ log: EmailLogDetail }>;

/** POST /admin/email-logs/:id/retry: only a failed one. */
export type RetryEmailResponse = ApiOk<{ message: string; log: EmailLogDetail }>;

export interface EmailLogStats {
  total: number;
  sent: number;
  pending: number;
  sending: number;
  failed: number;
  /** In the last 24 hours. */
  today: { sent: number; failed: number };
  byType: { type: EmailType; total: number; sent: number; failed: number }[];
}

/** GET /admin/email-logs/statistics */
export type EmailLogStatsResponse = ApiOk<{ stats: EmailLogStats }>;
