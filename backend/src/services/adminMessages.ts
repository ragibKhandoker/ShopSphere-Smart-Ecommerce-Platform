import type {
  AdminMessage as Contract,
  AdminMessageSummary,
  DeliveryChannel,
  DeliveryStatus,
  MessageAudience,
  MessageCategory,
  MessageChannels,
  MessageCta,
  MessageDeliveryRow,
  MessageOverview,
  MessageRole,
  MessageSegment,
  MessageStats,
  AdminMessageStatus,
  AdminMessageStatusFilter,
  MessageUserOption,
  NotificationPreferenceCategory,
  ReceivedMessage,
  RecipientPreview,
  SaveMessageRequest,
} from '@shopsphere/shared';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import AdminMessage, { DISPATCHED, EDITABLE, MESSAGE_STATUSES } from '../models/AdminMessage.ts';
import EmailJob from '../models/EmailJob.ts';
import MessageDelivery, { type DeliveryReason } from '../models/MessageDelivery.ts';
import Notification from '../models/Notification.ts';
import Order from '../models/Order.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { betweenDays, DAY_MS } from '../utils/days.ts';
import { snippet } from '../utils/messageFormat.ts';
import { intFromEnv } from '../utils/otp.ts';
import { EMAIL_RE, OBJECT_ID_RE, skipFor } from '../validators/commonValidator.ts';
import { isPromotional } from '../views/emails/adminMessageEmails.ts';
import type { Notice } from '../views/notifications/index.ts';
import { settleStatus, shift } from './adminMessageStatus.ts';
import { maskEmail, queueEmail, retryEmailJob } from './emailService.ts';
import { wanting } from './notificationPreferences.ts';
import { notifyMany, setRead } from './notifications.ts';
import { escapeRegex } from './productListing.ts';

// Admin Messages (docs/ADMIN_MESSAGES.md): an admin writes a message, chooses who gets it and how (in-app, email or
// both), and sends it now or at a set time. Sending happens here in the background, a batch of accounts at a time:
//
// - Only one server sends a message at once: it claims it (status sending, lockedUntil). A server that stops halfway
//   loses the lock, and the next one goes on from the last account done (cursor), never from the start.
// - Every recipient gets one MessageDelivery per channel (unique), so doing a batch twice sends nothing twice.
// - Settings decide: whoever switched this kind of message off for a channel is skipped on it, and the record says so.
// - Emails go through the email queue (services/emailService.ts); its hooks write the outcome back (emailHooks.ts).
//   "sent" means the mail server accepted it: nobody can know whether it reached the inbox.

type Id = mongoose.Types.ObjectId;

/** Accounts done in one go. */
const BATCH = intFromEnv('MESSAGE_BATCH_SIZE', 300, 1, 1000);
/** How long a sender holds a message without showing progress, before another may take it over. */
const LOCK_MS = 2 * 60 * 1000;
/** Emails saved at the same time. */
const AT_ONCE = 20;
/** "Active" and "recent" in the segments. */
const RECENT_DAYS = 30;

// ---------- What kind of message it is ----------

/** The notification setting that decides, by category. */
const PREFERENCE_OF: Record<MessageCategory, NotificationPreferenceCategory> = {
  general: 'accountUpdates',
  promotional: 'promotionalOffers',
  discount: 'promotionalOffers',
  product_update: 'accountUpdates',
  order_update: 'orderUpdates',
  payment: 'paymentUpdates',
  maintenance: 'accountUpdates',
  security: 'securityAlerts',
  important: 'accountUpdates',
  promotions: 'promotionalOffers',
  system: 'accountUpdates',
};

const PREFERENCE_LABEL: Partial<Record<NotificationPreferenceCategory, string>> = {
  accountUpdates: 'Account updates',
  promotionalOffers: 'Promotional offers',
  orderUpdates: 'Order updates',
  paymentUpdates: 'Payment updates',
  securityAlerts: 'Security alerts',
};

export const preferenceOf = (category: MessageCategory) => PREFERENCE_OF[category];

/** The notification in the inbox: a short version of the message, opening the whole of it. */
const noticeOf = (m: { _id: Id; title: string; content: string; category: MessageCategory }): Notice => ({
  type: isPromotional(m.category) ? 'promotion' : 'system_update',
  // Already asked per account before saving (deliverInApp), so the record can say who was skipped.
  preference: null,
  title: m.title,
  message: snippet(m.content, 400),
  link: `/messages/${m._id}`,
});

const notificationKey = (id: unknown) => `adminmsg:${id}`;
const emailKey = (id: unknown, user: unknown) => `adminmsg:${id}:${user}`;

// ---------- Who it is for ----------

/** Accounts that can receive messages at all. */
const OPEN = { isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null };

interface StoredAudience {
  type: MessageAudience['type'];
  roles?: MessageRole[];
  segment?: MessageSegment;
  users?: Id[];
}

const ROLE_LABEL: Record<MessageRole, string> = { customer: 'customers', seller: 'sellers', admin: 'admins' };
const SEGMENT_LABEL: Record<MessageSegment, string> = {
  customers_active: 'Active customers (last 30 days)',
  customers_inactive: 'Inactive customers (30+ days)',
  customers_with_orders: 'Customers with orders',
  customers_without_orders: 'Customers without orders',
  customers_recent_buyers: 'Recent buyers (last 30 days)',
  sellers_approved: 'Approved sellers',
};
/** What announcements (before Admin Messages) stored as their audience. */
const LEGACY_AUDIENCE: Record<string, { roles: MessageRole[]; label: string }> = {
  everyone: { roles: ['customer', 'seller', 'admin'], label: 'Everyone' },
  customers: { roles: ['customer'], label: 'All customers' },
  sellers: { roles: ['seller'], label: 'All sellers' },
};

export const audienceLabel = (a: StoredAudience | string | undefined): string => {
  if (!a) return 'Unknown';
  if (typeof a === 'string') return LEGACY_AUDIENCE[a]?.label ?? a;
  switch (a.type) {
    case 'all':
      return 'All customers and sellers';
    case 'roles': {
      const names = (a.roles ?? []).map((r) => ROLE_LABEL[r]);
      return names.length ? `All ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}` : 'Nobody';
    }
    case 'segment':
      return a.segment ? SEGMENT_LABEL[a.segment] : 'Unknown group';
    case 'users': {
      const n = a.users?.length ?? 0;
      return `${n} selected ${n === 1 ? 'account' : 'accounts'}`;
    }
  }
};

/** The accounts of an audience, as a User filter (OPEN not included). Segments are worked out now. */
const audienceFilter = async (a: StoredAudience, now = new Date()): Promise<Record<string, unknown>> => {
  const since = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  switch (a.type) {
    case 'all':
      return { role: { $in: ['customer', 'seller'] } };
    case 'roles':
      return { role: { $in: a.roles ?? [] } };
    case 'users':
      return { _id: { $in: a.users ?? [] } };
    case 'segment':
      switch (a.segment) {
        case 'customers_active':
          return { role: 'customer', $or: [{ lastSeenAt: { $gte: since } }, { lastLoginAt: { $gte: since } }] };
        case 'customers_inactive':
          return { role: 'customer', $nor: [{ lastSeenAt: { $gte: since } }, { lastLoginAt: { $gte: since } }] };
        case 'customers_with_orders':
          return { role: 'customer', _id: { $in: await Order.distinct('user') } };
        case 'customers_without_orders':
          return { role: 'customer', _id: { $nin: await Order.distinct('user') } };
        case 'customers_recent_buyers':
          return { role: 'customer', _id: { $in: await Order.distinct('user', { createdAt: { $gte: since }, status: { $ne: 'cancelled' } }) } };
        case 'sellers_approved':
          return { role: 'seller', 'seller.status': 'approved' };
        default:
          return { _id: { $in: [] } };
      }
  }
};

const storedAudience = (a: MessageAudience): StoredAudience => ({
  type: a.type,
  ...(a.type === 'roles' && { roles: [...new Set(a.roles ?? [])] }),
  ...(a.type === 'segment' && { segment: a.segment }),
  ...(a.type === 'users' && { users: [...new Set(a.userIds ?? [])].map((id) => new mongoose.Types.ObjectId(id)) }),
});

const publicAudience = (a: StoredAudience | string | undefined): MessageAudience => {
  if (!a) return { type: 'all' };
  if (typeof a === 'string') return { type: 'roles', roles: LEGACY_AUDIENCE[a]?.roles ?? [] };
  return {
    type: a.type,
    ...(a.type === 'roles' && { roles: a.roles ?? [] }),
    ...(a.type === 'segment' && { segment: a.segment }),
    ...(a.type === 'users' && { userIds: (a.users ?? []).map(String) }),
  };
};

interface Reader {
  _id: Id;
  name: string;
  email: string;
  isEmailVerified?: boolean;
}

/** The accounts of a filter after this one, by id: the filter's own condition on _id is kept. */
const after = (filter: Record<string, unknown>, last: Id | null) => (last ? { ...filter, _id: { ...((filter._id as object) ?? {}), $gt: last } } : filter);

const hasMailbox = (r: Reader) => Boolean(r.isEmailVerified && r.email && EMAIL_RE.test(r.email));

/** Counted as it will be when sending: who is in it, and who each channel reaches. */
export const previewRecipients = async ({ audience, category }: { audience: MessageAudience; category: MessageCategory }): Promise<RecipientPreview> => {
  const stored = storedAudience(audience);
  const filter: Record<string, unknown> = { ...(await audienceFilter(stored)), ...OPEN };
  const preference = preferenceOf(category);
  const out: RecipientPreview = {
    eligible: 0,
    inApp: { reach: 0, optedOut: 0 },
    email: { reach: 0, optedOut: 0, noVerifiedEmail: 0 },
    excluded: 0,
    preference: PREFERENCE_LABEL[preference] ?? preference,
  };
  let last: Id | null = null;
  for (;;) {
    const page = (await User.find(after(filter, last))
      .sort({ _id: 1 })
      .limit(1000)
      .select('email isEmailVerified')
      .lean()) as unknown as Reader[];
    if (!page.length) break;
    last = page.at(-1)!._id;
    const mailable = page.filter(hasMailbox);
    const [inApp, email] = await Promise.all([wanting(page.map((r) => r._id), preference, 'inApp'), wanting(mailable.map((r) => r._id), preference, 'email')]);
    out.eligible += page.length;
    out.inApp.reach += inApp.size;
    out.email.reach += email.size;
    out.email.noVerifiedEmail += page.length - mailable.length;
  }
  out.inApp.optedOut = out.eligible - out.inApp.reach;
  out.email.optedOut = out.eligible - out.email.noVerifiedEmail - out.email.reach;
  if (stored.type === 'users') out.excluded = (stored.users?.length ?? 0) - out.eligible;
  return out;
};

/** Up to 10 accounts for the picker, by name, email or id. Closed accounts aren't offered. */
export const searchRecipients = async (q: string): Promise<MessageUserOption[]> => {
  const text = q.trim();
  const match = OBJECT_ID_RE.test(text)
    ? { _id: text }
    : { $or: [{ name: { $regex: escapeRegex(text), $options: 'i' } }, { email: { $regex: escapeRegex(text), $options: 'i' } }] };
  const users = await User.find({ ...match, ...OPEN }).sort({ name: 1 }).limit(10).select('name email role').lean();
  return (users as unknown as (Reader & { role: MessageRole })[]).map((u) => ({ id: String(u._id), name: u.name, email: u.email, role: u.role }));
};

// ---------- Reading messages ----------

interface Doc {
  _id: Id;
  title: string;
  subject?: string;
  content?: string;
  category: MessageCategory;
  channels?: MessageChannels;
  audience?: StoredAudience | string;
  cta?: MessageCta;
  status?: AdminMessageStatus;
  scheduledAt?: Date;
  startedAt?: Date;
  sentAt?: Date;
  createdBy?: { name?: string } | null;
  createdAt: Date;
  updatedAt?: Date;
  stats?: MessageStats;
  // Announcements
  message?: string;
  link?: string;
  sentBy?: { name?: string } | null;
  recipients?: number;
  emails?: number;
}

const EMPTY_STATS: MessageStats = { recipients: 0, inApp: { sent: 0, skipped: 0, failed: 0 }, email: { queued: 0, sent: 0, skipped: 0, failed: 0 } };

const summaryOf = (d: Doc): BeforeJson<AdminMessageSummary> => {
  const legacy = !d.status;
  const stats: MessageStats = legacy
    ? { ...EMPTY_STATS, recipients: d.recipients ?? 0, inApp: { ...EMPTY_STATS.inApp, sent: d.recipients ?? 0 }, email: { ...EMPTY_STATS.email, queued: d.emails ?? 0 } }
    : {
        recipients: d.stats?.recipients ?? 0,
        inApp: { ...EMPTY_STATS.inApp, ...d.stats?.inApp },
        email: { ...EMPTY_STATS.email, ...d.stats?.email },
      };
  return {
    id: String(d._id),
    title: d.title,
    category: d.category,
    status: d.status ?? 'sent',
    channels: d.channels ? { inApp: d.channels.inApp, email: d.channels.email } : { inApp: true, email: (d.emails ?? 0) > 0 },
    audienceLabel: audienceLabel(d.audience),
    createdBy: (d.createdBy ?? d.sentBy)?.name ?? 'Deleted account',
    createdAt: d.createdAt,
    scheduledAt: d.scheduledAt ?? null,
    sentAt: d.sentAt ?? (legacy ? d.createdAt : null),
    stats,
    legacy,
  };
};

const readOne = async (id: string) =>
  (await AdminMessage.findById(id).populate('createdBy', 'name').populate('sentBy', 'name').lean()) as unknown as Doc | null;

const fullView = async (d: Doc): Promise<BeforeJson<Contract>> => {
  const audience = typeof d.audience === 'object' ? d.audience : undefined;
  let selectedUsers: MessageUserOption[] = [];
  if (audience?.type === 'users' && audience.users?.length) {
    const found = (await User.find({ _id: { $in: audience.users } }).select('name email role').lean()) as unknown as (Reader & { role: MessageRole })[];
    const byId = new Map(found.map((u) => [String(u._id), u]));
    selectedUsers = audience.users.map((id) => {
      const u = byId.get(String(id));
      return u ? { id: String(id), name: u.name, email: u.email, role: u.role } : { id: String(id), name: 'Deleted account', email: '', role: 'customer' };
    });
  }
  return {
    ...summaryOf(d),
    subject: d.subject || d.title,
    content: d.content ?? d.message ?? '',
    audience: publicAudience(d.audience),
    selectedUsers,
    cta: d.cta?.label && d.cta.link ? { label: d.cta.label, link: d.cta.link } : d.link ? { label: 'Open', link: d.link } : null,
    updatedAt: d.updatedAt ?? null,
    startedAt: d.startedAt ?? null,
  };
};

export const getMessage = async (id: string) => {
  const d = await readOne(id);
  return d && fullView(d);
};

/** "sent" includes the announcements, which have no status. */
const statusMatch = (s: AdminMessageStatus) => (s === 'sent' ? { $or: [{ status: 'sent' }, { status: { $exists: false } }] } : { status: s });

export interface MessageListQuery {
  status: AdminMessageStatusFilter;
  q?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

export const listMessages = async ({ status, q, from, to, page, limit }: MessageListQuery) => {
  const created = betweenDays(from, to);
  const search = q ? { $or: [{ title: { $regex: escapeRegex(q), $options: 'i' } }, { subject: { $regex: escapeRegex(q), $options: 'i' } }] } : null;
  // The counts per status: with the search and dates, whatever status is chosen.
  const base: Record<string, unknown> = { ...(created && { createdAt: created }), ...(search && { $and: [search] }) };
  const match = status === 'all' ? base : { ...base, $and: [...(search ? [search] : []), statusMatch(status)] };
  const [docs, total, grouped, overview] = await Promise.all([
    AdminMessage.find(match).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('createdBy', 'name').populate('sentBy', 'name').lean(),
    AdminMessage.countDocuments(match),
    AdminMessage.aggregate<{ _id: AdminMessageStatus; n: number }>([{ $match: base }, { $group: { _id: { $ifNull: ['$status', 'sent'] }, n: { $sum: 1 } } }]),
    messageOverview(),
  ]);
  const counts = Object.fromEntries([['all', 0], ...MESSAGE_STATUSES.map((s) => [s, 0])]) as Record<AdminMessageStatusFilter, number>;
  for (const g of grouped) {
    counts[g._id] = g.n;
    counts.all += g.n;
  }
  return { messages: (docs as unknown as Doc[]).map(summaryOf), counts, overview, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** The cards on top of the page, over every message ever sent. */
export const messageOverview = async (): Promise<MessageOverview> => {
  const sum = (path: string, legacy?: string) => ({ $sum: { $ifNull: [`$${path}`, legacy ? { $ifNull: [`$${legacy}`, 0] } : 0] } });
  const [row] = await AdminMessage.aggregate<Omit<MessageOverview, 'delivered'>>([
    { $match: { $or: [{ status: { $in: [...DISPATCHED, 'sending', 'scheduled'] } }, { status: { $exists: false } }] } },
    {
      $group: {
        _id: null,
        messagesSent: { $sum: { $cond: [{ $in: [{ $ifNull: ['$status', 'sent'] }, DISPATCHED] }, 1, 0] } },
        scheduled: { $sum: { $cond: [{ $eq: ['$status', 'scheduled'] }, 1, 0] } },
        inAppSent: sum('stats.inApp.sent', 'recipients'),
        emailsSent: sum('stats.email.sent'),
        emailsQueued: sum('stats.email.queued', 'emails'),
        failed: { $sum: { $add: [{ $ifNull: ['$stats.inApp.failed', 0] }, { $ifNull: ['$stats.email.failed', 0] }] } },
      },
    },
  ]);
  const r = row ?? { messagesSent: 0, scheduled: 0, inAppSent: 0, emailsSent: 0, emailsQueued: 0, failed: 0 };
  return {
    messagesSent: r.messagesSent,
    inAppSent: r.inAppSent,
    emailsSent: r.emailsSent,
    delivered: r.inAppSent + r.emailsSent,
    failed: r.failed,
    scheduled: r.scheduled,
    emailsQueued: r.emailsQueued,
  };
};

// ---------- Writing them ----------

export type Problem = 'not_found' | 'locked' | 'no_recipients' | 'in_past';
type Outcome<T> = { ok: true; value: T } | { ok: false; problem: Problem };
const refused = (problem: Problem): { ok: false; problem: Problem } => ({ ok: false, problem });

const fieldsOf = (body: SaveMessageRequest, adminId: string) => ({
  title: body.title,
  subject: body.subject || body.title,
  content: body.content,
  category: body.category,
  channels: { inApp: body.channels.inApp, email: body.channels.email },
  audience: storedAudience(body.audience),
  cta: body.cta ?? undefined,
  updatedBy: new mongoose.Types.ObjectId(adminId),
});

export const createMessage = async (adminId: string, body: SaveMessageRequest) => {
  const doc = await AdminMessage.create({ ...fieldsOf(body, adminId), status: 'draft', createdBy: adminId });
  return (await getMessage(String(doc._id)))!;
};

/** Only while nothing was sent: a draft, a scheduled one (stays scheduled) or a cancelled one (back to draft). */
export const updateMessage = async (adminId: string, id: string, body: SaveMessageRequest): Promise<Outcome<BeforeJson<Contract>>> => {
  const now = await AdminMessage.findById(id).select('status').lean();
  if (!now) return refused('not_found');
  if (!EDITABLE.includes(now.status as (typeof EDITABLE)[number])) return refused('locked');
  const fields = fieldsOf(body, adminId);
  const done = await AdminMessage.updateOne(
    { _id: id, status: now.status },
    { $set: { ...fields, ...(now.status === 'cancelled' && { status: 'draft' }) }, ...(!body.cta && { $unset: { cta: 1 } }) },
  );
  // The scheduler took it in the meantime.
  if (!done.modifiedCount && !done.matchedCount) return refused('locked');
  return { ok: true, value: (await getMessage(id))! };
};

/** Only one that was never sent: a draft or a cancelled one. */
export const deleteMessage = async (id: string): Promise<Outcome<{ title: string }>> => {
  const doc = await AdminMessage.findOneAndDelete({ _id: id, status: { $in: ['draft', 'cancelled'] } }).lean();
  if (doc) return { ok: true, value: { title: doc.title } };
  return refused((await AdminMessage.exists({ _id: id })) ? 'locked' : 'not_found');
};

const hasRecipients = async (d: Doc) => Boolean(await User.exists({ ...(await audienceFilter(d.audience as StoredAudience)), ...OPEN }));

/** Sends it now (in the background): a draft, a cancelled one or a scheduled one ahead of its time. */
export const sendMessage = async (adminId: string, id: string): Promise<Outcome<BeforeJson<Contract>>> => {
  const d = await readOne(id);
  if (!d) return refused('not_found');
  if (!EDITABLE.includes(d.status as (typeof EDITABLE)[number])) return refused('locked');
  if (!(await hasRecipients(d))) return refused('no_recipients');
  const now = new Date();
  const done = await AdminMessage.updateOne(
    { _id: id, status: d.status },
    // lockedUntil in the past: free for the first sender to take, which is this server, right away.
    { $set: { status: 'sending', startedAt: now, lockedUntil: new Date(0), updatedBy: adminId }, $unset: { scheduledAt: 1, cursor: 1 } },
  );
  if (!done.modifiedCount) return refused('locked');
  kickDispatch();
  return { ok: true, value: (await getMessage(id))! };
};

export const scheduleMessage = async (adminId: string, id: string, at: Date): Promise<Outcome<BeforeJson<Contract>>> => {
  if (at.getTime() <= Date.now() + 30_000) return refused('in_past');
  const d = await readOne(id);
  if (!d) return refused('not_found');
  if (!EDITABLE.includes(d.status as (typeof EDITABLE)[number])) return refused('locked');
  if (!(await hasRecipients(d))) return refused('no_recipients');
  const done = await AdminMessage.updateOne({ _id: id, status: d.status }, { $set: { status: 'scheduled', scheduledAt: at, updatedBy: adminId } });
  if (!done.modifiedCount && !done.matchedCount) return refused('locked');
  return { ok: true, value: (await getMessage(id))! };
};

/** Only a scheduled one: once sending started it can't be stopped halfway. */
export const cancelMessage = async (adminId: string, id: string): Promise<Outcome<BeforeJson<Contract>>> => {
  const done = await AdminMessage.updateOne({ _id: id, status: 'scheduled' }, { $set: { status: 'cancelled', updatedBy: adminId } });
  if (!done.modifiedCount) return refused((await AdminMessage.exists({ _id: id })) ? 'locked' : 'not_found');
  return { ok: true, value: (await getMessage(id))! };
};

// ---------- Sending ----------

interface Sending {
  _id: Id;
  title: string;
  subject?: string;
  content: string;
  category: MessageCategory;
  channels: MessageChannels;
  audience: StoredAudience;
  cta?: MessageCta;
  cursor?: Id;
}

/** Counts some deliveries of a channel as moved from one status to another. */
const count = (id: Id, channel: DeliveryChannel, from: DeliveryStatus | null, to: DeliveryStatus, n: number) =>
  n > 0 ? AdminMessage.updateOne({ _id: id }, { $inc: shift(channel, from, to, n) }, { timestamps: false }) : null;

/** Moves these pending deliveries on, and counts what really moved. */
const settle = async (m: Sending, channel: DeliveryChannel, users: Id[], to: DeliveryStatus, extra: { reason?: DeliveryReason; sentAt?: Date } = {}) => {
  if (!users.length) return;
  const at = new Date();
  const done = await MessageDelivery.updateMany(
    { message: m._id, channel, user: { $in: users }, status: 'pending' },
    { $set: { status: to, lastAttemptAt: at, ...extra }, $inc: { attempts: 1 }, $unset: { retry: 1, ...(!extra.reason && { reason: 1, error: 1 }) } },
  );
  await count(m._id, channel, null, to, done.modifiedCount);
};

/** In the inbox of each pending account that wants it. */
const deliverInApp = async (m: Sending, users: Id[]) => {
  if (!users.length) return;
  const preference = preferenceOf(m.category);
  const wanted = await wanting(users, preference, 'inApp');
  const toSend = users.filter((u) => wanted.has(String(u)));
  await settle(
    m,
    'inApp',
    users.filter((u) => !wanted.has(String(u))),
    'skipped',
    { reason: 'opted_out' },
  );
  if (!toSend.length) return;
  const key = notificationKey(m._id);
  await notifyMany(toSend, key, noticeOf(m));
  // Saved now or before (a batch done twice): either way it is there.
  const there = new Set((await Notification.find({ key, user: { $in: toSend } }).distinct('user')).map(String));
  await settle(
    m,
    'inApp',
    toSend.filter((u) => there.has(String(u))),
    'sent',
    { sentAt: new Date() },
  );
  await settle(
    m,
    'inApp',
    toSend.filter((u) => !there.has(String(u))),
    'failed',
    { reason: 'not_saved' },
  );
};

/** Into the email queue, for each pending account with a confirmed address that wants it. */
const deliverEmail = async (m: Sending, readers: Reader[]) => {
  if (!readers.length) return;
  const preference = preferenceOf(m.category);
  const mailable = readers.filter(hasMailbox);
  await settle(
    m,
    'email',
    readers.filter((r) => !hasMailbox(r)).map((r) => r._id),
    'skipped',
    { reason: 'no_verified_email' },
  );
  const wanted = await wanting(
    mailable.map((r) => r._id),
    preference,
    'email',
  );
  await settle(
    m,
    'email',
    mailable.filter((r) => !wanted.has(String(r._id))).map((r) => r._id),
    'skipped',
    { reason: 'opted_out' },
  );
  const toMail = mailable.filter((r) => wanted.has(String(r._id)));
  // queued before it is in the queue: the email worker may send it at once, and its hook moves it on from queued.
  await settle(
    m,
    'email',
    toMail.map((r) => r._id),
    'queued',
  );
  for (let i = 0; i < toMail.length; i += AT_ONCE) {
    await Promise.all(
      toMail.slice(i, i + AT_ONCE).map(async (r) => {
        const ok = await queueEmail({
          key: emailKey(m._id, r._id),
          to: r.email,
          user: r._id,
          template: 'adminMessage',
          data: {
            messageId: String(m._id),
            userId: String(r._id),
            name: r.name,
            category: m.category,
            preference,
            title: m.title,
            subject: m.subject || m.title,
            content: m.content,
            ...(m.cta?.label && m.cta.link && { cta: { label: m.cta.label, link: m.cta.link } }),
          },
          bulk: true,
          wanted: true,
        });
        if (!ok) await moveQueued(m._id, r._id, 'failed', { reason: 'not_queued' });
      }),
    );
  }
};

/** One email delivery out of queued (the queue refused it, or the retry found it sent already). */
const moveQueued = async (message: Id, user: Id, to: DeliveryStatus, extra: { reason?: DeliveryReason; sentAt?: Date }) => {
  const before = await MessageDelivery.findOneAndUpdate({ message, user, channel: 'email', status: 'queued' }, { $set: { status: to, ...extra } }).lean();
  if (before) await count(message, 'email', 'queued', to, 1);
};

/** One batch of accounts: a delivery per channel for each (once), then the pending ones are done. */
const sendBatch = async (m: Sending, readers: Reader[]) => {
  const channels = (['inApp', 'email'] as const).filter((c) => m.channels[c]);
  const users = readers.map((r) => r._id);
  await MessageDelivery.bulkWrite(
    channels.flatMap((channel) =>
      users.map((user) => ({ updateOne: { filter: { message: m._id, user, channel }, update: { $setOnInsert: { status: 'pending' } }, upsert: true } })),
    ),
    { ordered: false },
  );
  for (const channel of channels) {
    const pending = new Set(
      (await MessageDelivery.find({ message: m._id, channel, user: { $in: users }, status: 'pending' }).distinct('user')).map(String),
    );
    const todo = readers.filter((r) => pending.has(String(r._id)));
    if (channel === 'inApp') await deliverInApp(m, todo.map((r) => r._id));
    else await deliverEmail(m, todo);
  }
};

/** Takes the next message that is due, or whose sender stopped. */
const claim = (now: Date) =>
  AdminMessage.findOneAndUpdate(
    {
      $or: [
        { status: 'scheduled', scheduledAt: { $lte: now } },
        { status: 'sending', lockedUntil: { $lte: now } },
      ],
    },
    [{ $set: { status: 'sending', lockedUntil: new Date(now.getTime() + LOCK_MS), startedAt: { $ifNull: ['$startedAt', now] } } }],
    { sort: { scheduledAt: 1, _id: 1 }, returnDocument: 'after', timestamps: false, updatePipeline: true },
  ).lean() as unknown as Promise<Sending | null>;

/** Sends one claimed message to the rest of its audience, a batch at a time. */
const dispatch = async (m: Sending) => {
  const filter: Record<string, unknown> = { ...(await audienceFilter(m.audience)), ...OPEN };
  let cursor = m.cursor ?? null;
  for (;;) {
    const readers = (await User.find(after(filter, cursor))
      .sort({ _id: 1 })
      .limit(BATCH)
      .select('name email isEmailVerified')
      .lean()) as unknown as Reader[];
    if (!readers.length) break;
    await sendBatch(m, readers);
    cursor = readers.at(-1)!._id;
    const kept = await AdminMessage.updateOne(
      { _id: m._id, status: 'sending' },
      { $set: { cursor, lockedUntil: new Date(Date.now() + LOCK_MS) }, $inc: { 'stats.recipients': readers.length } },
      { timestamps: false },
    );
    // Taken over by another server that thought this one had stopped: it goes on from here.
    if (!kept.matchedCount) return;
  }
  await AdminMessage.updateOne({ _id: m._id, status: 'sending' }, { $set: { status: 'sent', sentAt: new Date() }, $unset: { lockedUntil: 1 } }, { timestamps: false });
  await settleStatus(m._id);
  console.log(`[messages] "${m.title}" sent`);
};

let running: Promise<number> | null = null;
let again = false;

/**
 * Sends every message that is due (and takes over those whose sender stopped). One run at a time per server; asked
 * while running, it runs once more after. Returns how many messages it worked on. Never throws.
 */
export const processDueMessages = (): Promise<number> => {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let n = 0;
    do {
      again = false;
      for (;;) {
        let m: Sending | null = null;
        try {
          m = await claim(new Date());
          if (!m) break;
          n++;
          await dispatch(m);
        } catch (err) {
          // It keeps its lock until it runs out; then the next round goes on from the last batch done.
          console.error(`[messages] sending ${m ? `"${m.title}"` : ''} stopped:`, (err as Error).message);
          break;
        }
      }
    } while (again);
    return n;
  })().finally(() => {
    running = null;
  });
  return running;
};

const kickDispatch = () => setImmediate(() => void processDueMessages());

/** Starts the rounds (scheduled messages, senders that stopped). The function it returns stops them. */
export const startMessageScheduler = ({ everyMs = intFromEnv('MESSAGE_SCHEDULER_INTERVAL_SECONDS', 15, 5, 3600) * 1000 } = {}) => {
  let stopped = false;
  const tick = () => {
    if (!stopped) void processDueMessages();
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
};

// ---------- Deliveries, and trying again ----------

const REASON_TEXT: Record<DeliveryReason, string> = {
  opted_out: 'Switched off in their notification settings',
  no_verified_email: 'No confirmed email address',
  account_closed: 'Account blocked or closed',
  not_saved: 'Couldn’t be saved',
  not_queued: 'Couldn’t be added to the email queue',
  email_failed: 'The mail server didn’t accept it',
};

export const listDeliveries = async (id: string, { channel, status, page, limit }: { channel?: DeliveryChannel; status?: DeliveryStatus; page: number; limit: number }) => {
  const match = { message: new mongoose.Types.ObjectId(id), ...(channel && { channel }), ...(status && { status }) };
  const [docs, total] = await Promise.all([
    MessageDelivery.find(match).sort({ _id: 1 }).skip(skipFor({ page, limit })).limit(limit).populate('user', 'name email').lean(),
    MessageDelivery.countDocuments(match),
  ]);
  type Row = { _id: Id; user: (Reader & { _id: Id }) | null; channel: DeliveryChannel; status: DeliveryStatus; reason?: DeliveryReason; error?: string; attempts: number; lastAttemptAt?: Date; sentAt?: Date };
  const rows = docs as unknown as Row[];
  const keys = rows.filter((r) => r.channel === 'email' && r.user).map((r) => emailKey(id, r.user!._id));
  const jobs = keys.length ? ((await EmailJob.find({ key: { $in: keys } }).select('key attempts lastAttemptAt').lean()) as unknown as { key: string; attempts: number; lastAttemptAt?: Date }[]) : [];
  const jobOf = new Map(jobs.map((j) => [j.key, j]));
  const deliveries: BeforeJson<MessageDeliveryRow>[] = rows.map((r) => {
    const job = r.channel === 'email' && r.user ? jobOf.get(emailKey(id, r.user._id)) : undefined;
    const reason = r.reason ? REASON_TEXT[r.reason] + (r.reason === 'email_failed' && r.error ? `: ${r.error.slice(0, 160)}` : '') : null;
    return {
      id: String(r._id),
      recipient: r.user?.name ?? 'Deleted account',
      email: r.user?.email ? maskEmail(r.user.email) : '',
      channel: r.channel,
      status: r.status,
      reason,
      attempts: job ? Math.max(job.attempts, r.attempts) : r.attempts,
      lastAttemptAt: job?.lastAttemptAt ?? r.lastAttemptAt ?? null,
      sentAt: r.sentAt ?? null,
    };
  });
  return { deliveries, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** Left pending this long by a retry that stopped: taken again by the next one. */
const STALE_MS = 10 * 60 * 1000;

/**
 * Tries the failed deliveries once more; the others are never touched. Each is claimed (failed → pending) by one
 * retry only, so pressing twice or two admins at once never sends anything twice.
 */
export const retryFailed = async (adminId: string, id: string): Promise<Outcome<{ inApp: number; email: number; message: BeforeJson<Contract> }>> => {
  const d = await readOne(id);
  if (!d) return refused('not_found');
  if (!d.status || !DISPATCHED.includes(d.status as (typeof DISPATCHED)[number])) return refused('locked');
  const m = { ...d, content: d.content ?? '', channels: d.channels!, audience: d.audience as StoredAudience } as Sending;
  const token = crypto.randomUUID();
  const retried = { inApp: 0, email: 0 };
  for (const channel of ['inApp', 'email'] as const) {
    const took = await MessageDelivery.updateMany({ message: m._id, channel, status: 'failed' }, { $set: { status: 'pending', retry: token } });
    await count(m._id, channel, 'failed', 'pending', took.modifiedCount);
    await MessageDelivery.updateMany(
      { message: m._id, channel, status: 'pending', updatedAt: { $lt: new Date(Date.now() - STALE_MS) } },
      { $set: { retry: token } },
    );
    for (;;) {
      const batch = await MessageDelivery.find({ message: m._id, channel, status: 'pending', retry: token }).limit(BATCH).select('user').lean();
      if (!batch.length) break;
      const users = batch.map((b) => b.user as Id);
      retried[channel] += users.length;
      const readers = (await User.find({ _id: { $in: users }, ...OPEN }).select('name email isEmailVerified').lean()) as unknown as Reader[];
      const open = new Set(readers.map((r) => String(r._id)));
      await settle(m, channel, users.filter((u) => !open.has(String(u))), 'skipped', { reason: 'account_closed' });
      if (channel === 'inApp') await deliverInApp(m, readers.map((r) => r._id));
      else await retryEmails(m, readers);
    }
  }
  await AdminMessage.updateOne({ _id: m._id }, { $set: { updatedBy: adminId } }, { timestamps: false });
  await settleStatus(m._id);
  return { ok: true, value: { ...retried, message: (await getMessage(id))! } };
};

/** An email that failed: its job in the queue again, or a new job when there is none to restart. */
const retryEmails = async (m: Sending, readers: Reader[]) => {
  const jobs = (await EmailJob.find({ key: { $in: readers.map((r) => emailKey(m._id, r._id)) } }).select('key status data').lean()) as unknown as {
    _id: Id;
    key: string;
    status: string;
    data?: unknown;
  }[];
  const jobOf = new Map(jobs.map((j) => [j.key, j]));
  const fresh: Reader[] = [];
  for (const r of readers) {
    const job = jobOf.get(emailKey(m._id, r._id));
    if (!job) fresh.push(r);
    else if (job.status === 'sent') await settle(m, 'email', [r._id], 'sent', { sentAt: new Date() });
    else if (job.status === 'failed' && job.data) {
      // Settings first: switched off since, it isn't sent again.
      if (!hasMailbox(r)) await settle(m, 'email', [r._id], 'skipped', { reason: 'no_verified_email' });
      else if (!(await wanting([r._id], preferenceOf(m.category), 'email')).size) await settle(m, 'email', [r._id], 'skipped', { reason: 'opted_out' });
      else {
        await settle(m, 'email', [r._id], 'queued');
        const again = await retryEmailJob(job._id);
        if (!again.ok) await moveQueued(m._id, r._id, 'failed', { reason: 'not_queued' });
      }
    } else if (job.status === 'failed') {
      // Nothing left to send from: a new job with the same key.
      await EmailJob.deleteOne({ _id: job._id, status: 'failed' });
      fresh.push(r);
    } else {
      // Still in the queue (pending or sending): its hook will say how it went.
      await settle(m, 'email', [r._id], 'queued');
    }
  }
  if (fresh.length) await deliverEmail(m, fresh);
};

// ---------- The recipient's own copy ----------

/** Only an account it was sent to (on any channel) can open it; to anyone else it doesn't exist. */
export const receivedMessage = async (userId: string, id: string): Promise<BeforeJson<ReceivedMessage> | null> => {
  const mine = await MessageDelivery.findOne({ message: id, user: userId, status: { $in: ['sent', 'queued'] } })
    .sort({ sentAt: 1 })
    .select('sentAt createdAt')
    .lean();
  if (!mine) return null;
  const [d, notification] = await Promise.all([
    AdminMessage.findOne({ _id: id, status: { $in: [...DISPATCHED, 'sending'] } }).select('title content category cta').lean() as unknown as Promise<Doc | null>,
    Notification.findOne({ user: userId, key: notificationKey(id), deletedAt: null }).select('readAt').lean() as unknown as Promise<{ _id: Id; readAt: Date | null } | null>,
  ]);
  if (!d) return null;
  return {
    id,
    title: d.title,
    content: d.content ?? '',
    category: d.category,
    cta: d.cta?.label && d.cta.link ? { label: d.cta.label, link: d.cta.link } : null,
    receivedAt: mine.sentAt ?? mine.createdAt,
    notificationId: notification ? String(notification._id) : null,
    isRead: notification ? Boolean(notification.readAt) : true,
  };
};

/** Marks its notification read. null: not theirs. */
export const markMessageRead = async (userId: string, id: string) => {
  const message = await receivedMessage(userId, id);
  if (!message) return null;
  if (!message.notificationId) return { unread: await Notification.countDocuments({ user: userId, deletedAt: null, readAt: null }) };
  const done = await setRead(userId, message.notificationId, true);
  return { unread: done?.unread ?? 0 };
};
