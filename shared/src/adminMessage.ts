// Admin Messages (docs/ADMIN_MESSAGES.md): an admin writes one message and sends it to chosen accounts, as an in-app
// notification, an email or both, now or at a set time. Admins only under /api/v1/admin/messages; a recipient reads their
// own copy under /api/v1/messages. They replace the earlier Announcements, whose history they keep showing.
import type { ApiOk, IsoDate, PaginationMeta } from './common.ts';

export type MessageCategory =
  | 'general'
  | 'promotional'
  | 'discount'
  | 'product_update'
  | 'order_update'
  | 'payment'
  | 'maintenance'
  | 'security'
  | 'important'
  // Sent before Admin Messages existed (announcements): read only.
  | 'promotions'
  | 'system';

/**
 * draft → scheduled → sending → sent | partially_failed | failed; a draft or scheduled one can be cancelled.
 * sent: nothing failed (emails may still be waiting in the queue); partially_failed: some deliveries failed and
 * some succeeded; failed: every attempted delivery failed.
 */
export type AdminMessageStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'partially_failed' | 'failed' | 'cancelled';

export type MessageRole = 'customer' | 'seller' | 'admin';

/** Groups worked out from the database when the message is sent. "Active": signed in or seen in the last 30 days. */
export type MessageSegment =
  | 'customers_active'
  | 'customers_inactive'
  | 'customers_with_orders'
  | 'customers_without_orders'
  | 'customers_recent_buyers'
  | 'sellers_approved';

/**
 * all: every customer and seller (admins only when chosen by role). roles: every account of those roles.
 * segment: one group. users: accounts picked one by one (up to 500).
 */
export interface MessageAudience {
  type: 'all' | 'roles' | 'segment' | 'users';
  roles?: MessageRole[];
  segment?: MessageSegment;
  /** Account ids. The server checks each one and leaves out those that can't receive messages. */
  userIds?: string[];
}

export interface MessageChannels {
  inApp: boolean;
  email: boolean;
}

/** A button under the message: a page of this site (/shop) or an https:// address. */
export interface MessageCta {
  label: string;
  link: string;
}

/**
 * POST /admin/messages (a draft), PATCH /admin/messages/:id (only while draft, scheduled or cancelled).
 * `content` is plain text with a little formatting: **bold**, *italic*, lines starting with "- " for a list, and
 * [text](https://… or /page) for a link. Anything else, HTML included, is shown as typed, never run.
 */
export interface SaveMessageRequest {
  title: string;
  /** The email's subject. Defaults to the title. */
  subject?: string;
  content: string;
  category: Exclude<MessageCategory, 'promotions' | 'system'>;
  channels: MessageChannels;
  audience: MessageAudience;
  cta?: MessageCta | null;
}

/** POST /admin/messages/:id/send: right away. `confirm` must be true: nothing is sent while still editing. */
export interface SendMessageRequest {
  confirm: true;
}

/** POST /admin/messages/:id/schedule: at a time in the future (ISO 8601, any offset; shown in Bangladesh time). */
export interface ScheduleMessageRequest {
  confirm: true;
  scheduledAt: IsoDate;
}

/** Per channel. queued: in the email queue (not yet handed to the mail server). */
export interface MessageStats {
  recipients: number;
  inApp: { sent: number; skipped: number; failed: number };
  email: { queued: number; sent: number; skipped: number; failed: number };
}

export interface AdminMessageSummary {
  id: string;
  title: string;
  category: MessageCategory;
  status: AdminMessageStatus;
  channels: MessageChannels;
  /** "All customers", "3 selected accounts", … */
  audienceLabel: string;
  createdBy: string;
  createdAt: IsoDate;
  scheduledAt: IsoDate | null;
  sentAt: IsoDate | null;
  stats: MessageStats;
  /** Sent before Admin Messages existed: no per-recipient records. */
  legacy: boolean;
}

export interface AdminMessage extends AdminMessageSummary {
  subject: string;
  content: string;
  audience: MessageAudience;
  /** For audience users: the picked accounts, as names (an account deleted since: "Deleted account"). */
  selectedUsers: MessageUserOption[];
  cta: MessageCta | null;
  updatedAt: IsoDate | null;
  startedAt: IsoDate | null;
}

export interface MessageOverview {
  messagesSent: number;
  inAppSent: number;
  /** Accepted by the mail server (not proof of reaching the inbox). */
  emailsSent: number;
  delivered: number;
  failed: number;
  scheduled: number;
  emailsQueued: number;
}

export type AdminMessageStatusFilter = AdminMessageStatus | 'all';

/** GET /admin/messages?status=&q=&from=&to=&page=&limit= */
export type AdminMessageListResponse = ApiOk<
  PaginationMeta & { messages: AdminMessageSummary[]; counts: Record<AdminMessageStatusFilter, number>; overview: MessageOverview }
>;
export type AdminMessageResponse = ApiOk<{ message: AdminMessage }>;
export type AdminMessageActionResponse = ApiOk<{ notice: string; message: AdminMessage }>;

// ---------- Recipients ----------

/** POST /admin/messages/preview-recipients: worked out by the server, as it will be when sending. */
export interface PreviewRecipientsRequest {
  audience: MessageAudience;
  channels: MessageChannels;
  category: SaveMessageRequest['category'];
}

export interface RecipientPreview {
  /** Accounts in the audience that can get messages (active, not closed). */
  eligible: number;
  inApp: { reach: number; optedOut: number };
  email: { reach: number; optedOut: number; noVerifiedEmail: number };
  /** Picked accounts that can't get messages (blocked, closed or not found). */
  excluded: number;
  /** The setting that decides, e.g. "Promotional offers". */
  preference: string;
}
export type RecipientPreviewResponse = ApiOk<{ preview: RecipientPreview }>;

export interface MessageUserOption {
  id: string;
  name: string;
  email: string;
  role: MessageRole;
}
/** GET /admin/messages/recipients?q= : up to 10 accounts by name, email or id. */
export type MessageUserSearchResponse = ApiOk<{ users: MessageUserOption[] }>;

// ---------- Deliveries ----------

export type DeliveryChannel = 'inApp' | 'email';
/**
 * pending: being worked on. queued: in the email queue. sent: in-app saved / email accepted by the mail server.
 * skipped: not sent on purpose (switched off in settings, no confirmed email). failed: tried and gave up.
 */
export type DeliveryStatus = 'pending' | 'queued' | 'sent' | 'skipped' | 'failed';

export interface MessageDeliveryRow {
  id: string;
  recipient: string;
  /** Masked: ra***@gmail.com. */
  email: string;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  /** Why skipped or failed, in plain words; never a credential. */
  reason: string | null;
  attempts: number;
  lastAttemptAt: IsoDate | null;
  sentAt: IsoDate | null;
}
/** GET /admin/messages/:id/deliveries?channel=&status=&page= */
export type MessageDeliveryListResponse = ApiOk<PaginationMeta & { deliveries: MessageDeliveryRow[] }>;

/** POST /admin/messages/:id/retry-failed: only failed deliveries, each at most once at a time. */
export type RetryFailedResponse = ApiOk<{ notice: string; retried: { inApp: number; email: number }; message: AdminMessage }>;

// ---------- The recipient's own copy ----------

export interface ReceivedMessage {
  id: string;
  title: string;
  content: string;
  category: MessageCategory;
  cta: MessageCta | null;
  receivedAt: IsoDate;
  /** The in-app notification of it, when there is one: for marking it read. */
  notificationId: string | null;
  isRead: boolean;
}
/** GET /messages/:id: only a message sent to the signed-in account. */
export type ReceivedMessageResponse = ApiOk<{ message: ReceivedMessage }>;
/** PATCH /messages/:id/read */
export type ReadMessageResponse = ApiOk<{ unread: number }>;
