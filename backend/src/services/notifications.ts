import type { Notification as Contract, NotificationCategory, NotificationDetails, NotificationStats } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Notification, { NOTIFICATION_CATEGORIES, NOTIFICATION_TYPES } from '../models/Notification.ts';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { betweenDays, today } from '../utils/days.ts';
import { OBJECT_ID_RE, skipFor } from '../validators/commonValidator.ts';
import type { NotificationFilters } from '../validators/notificationValidator.ts';
import type { Notice } from '../views/notifications/index.ts';
import { preferenceOfNotice } from '../views/notifications/preferences.ts';
import { pushPayloadOf } from '../views/notifications/push.ts';
import { pushInBackground } from './pushNotifications.ts';
import { containing } from './inventory.ts';
import { wanting, wants } from './notificationPreferences.ts';
import { isRealtimeOn, pushToUser, REALTIME_EVENTS } from './realtime.ts';

// The notifications of one account. `userId` always comes from the access token: every query has it, so
// somebody else's notification is simply not found.

type Id = mongoose.Types.ObjectId;

interface Doc {
  _id: Id;
  type: Contract['type'];
  category: NotificationCategory;
  title: string;
  message: string;
  order?: Id;
  orderNumber?: string;
  product?: Id;
  link?: string;
  details?: NotificationDetails;
  stockQuantity?: number;
  previousPrice?: number;
  currentPrice?: number;
  discountPercentage?: number;
  readAt: Date | null;
  createdAt: Date;
}

// ---------- Writing one ----------

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Only the fields that have a value, each within its length; undefined when none has. */
const cleanDetails = (details?: NotificationDetails) => {
  const kept = Object.entries(details ?? {}).flatMap(([k, v]) => (typeof v === 'string' && v.trim() ? [[k, cut(v.trim(), k === 'reason' ? 300 : 80)]] : []));
  return kept.length ? (Object.fromEntries(kept) as NotificationDetails) : undefined;
};

/** What the notification says, as it is saved: the same for everyone who gets it. */
const contentsOf = ({ type, title, message, link, order, product, productTitle, stockQuantity, priceDrop, details }: Notice) => ({
  type,
  category: NOTIFICATION_TYPES[type],
  title: cut(title, 120),
  message: cut(message, 400),
  link,
  details: cleanDetails(details),
  ...(order && { order: new mongoose.Types.ObjectId(order.id), orderNumber: order.orderNumber }),
  ...(product && { product: new mongoose.Types.ObjectId(product) }),
  ...(productTitle && { productTitle: cut(productTitle, 200) }),
  ...(stockQuantity !== undefined && { stockQuantity }),
  ...priceDrop,
});

/**
 * Puts a notification in an account's inbox. `key` names the event: the same one is never added twice.
 * Never throws: what it is about has already happened. Returns false if it wasn't saved. An account that has
 * this kind of notification switched off gets none, which is fine (true): there is nothing to try again.
 */
export const notify = async (userId: unknown, key: string, notice: Notice) => {
  let doc;
  try {
    if (!(await wants(userId, preferenceOfNotice(notice), 'inApp'))) return true;
    doc = await Notification.create({
      user: new mongoose.Types.ObjectId(String(userId)),
      key,
      ...contentsOf(notice),
    });
  } catch (err) {
    // There already: exactly what the key is for.
    if ((err as { code?: number }).code === 11000) return true;
    console.error(`[notifications] ${notice.type} not saved:`, (err as Error).message);
    return false;
  }
  // Saved first, so it is there also for tabs that are closed now. Then to the open ones, live, and to the
  // devices with push notifications.
  await pushNew(String(doc.user), doc.toObject() as unknown as Doc);
  pushInBackground([doc.user], pushPayloadOf(doc.toObject() as unknown as Doc));
  return true;
};

/**
 * The same notification for many accounts at once (admin messages, admins, a price drop): one write for all of them. `key` is
 * unique per account, like in `notify`, so an account that already has it doesn't get it again. Never throws.
 * Accounts that have this kind switched off are left out.
 * `saved`: how many are new, and pushed to the tabs that are open. `ok`: false only when some couldn't be
 * saved for another reason than being there already, so the caller can try again later.
 */
export const notifyMany = async (userIds: readonly unknown[], key: string, notice: Notice) => {
  if (!userIds.length) return { saved: 0, ok: true };
  const shared = { key, ...contentsOf(notice) };
  const preference = preferenceOfNotice(notice);
  let readers = userIds.map(String);
  let saved: Doc[];
  let ok = true;
  try {
    if (preference) {
      const wanted = await wanting(readers, preference, 'inApp');
      readers = readers.filter((id) => wanted.has(id));
      if (!readers.length) return { saved: 0, ok: true };
    }
    saved = (await Notification.insertMany(
      readers.map((id) => ({ ...shared, user: new mongoose.Types.ObjectId(id) })),
      { ordered: false },
    )) as unknown as Doc[];
  } catch (err) {
    // With ordered: false the others are saved anyway; those that were are in insertedDocs.
    const { insertedDocs = [], code, writeErrors } = err as { insertedDocs?: Doc[]; code?: number; writeErrors?: { code?: number }[] };
    ok = Boolean(code === 11000 || (writeErrors?.length && writeErrors.every((e) => e.code === 11000)));
    if (!ok) console.error(`[notifications] ${notice.type} not saved for everyone:`, (err as Error).message);
    saved = insertedDocs;
  }
  const docs = saved.map((d) => ((d as unknown as { toObject?: () => Doc }).toObject?.() ?? d) as Doc & { user: Id });
  await pushMany(docs);
  // The same message for everyone. The id is one copy's: enough to name the notification on the device.
  if (docs.length) pushInBackground(docs.map((d) => d.user), pushPayloadOf(docs[0]));
  return { saved: saved.length, ok };
};

/** Like pushNew, for many accounts: one count query for all of them. Never throws. */
const pushMany = async (docs: (Doc & { user: Id })[]) => {
  if (!isRealtimeOn() || !docs.length) return;
  try {
    const [notifications, counts] = await Promise.all([
      views(docs),
      Notification.aggregate<{ _id: Id; unread: number }>([
        { $match: { user: { $in: docs.map((d) => d.user) }, deletedAt: null, readAt: null } },
        { $group: { _id: '$user', unread: { $sum: 1 } } },
      ]),
    ]);
    const unread = new Map(counts.map((c) => [String(c._id), c.unread]));
    docs.forEach((d, i) => {
      const userId = String(d.user);
      pushToUser(userId, REALTIME_EVENTS.notificationNew, { notification: notifications[i], unread: unread.get(userId) ?? 0 });
    });
  } catch (err) {
    console.error('[notifications] live push failed:', (err as Error).message);
  }
};

/** Only after a new one was saved: an event reported twice is pushed once. Never throws. */
const pushNew = async (userId: string, doc: Doc) => {
  if (!isRealtimeOn()) return;
  try {
    const [[notification], unread] = await Promise.all([views([doc]), unreadCount(userId)]);
    pushToUser(userId, REALTIME_EVENTS.notificationNew, { notification, unread });
  } catch (err) {
    console.error('[notifications] live push failed:', (err as Error).message);
  }
};

/** The other tabs of this account take over the new count. */
const pushCount = (userId: string, unread: number) => {
  pushToUser(userId, REALTIME_EVENTS.notificationCount, { unread });
  return unread;
};

// ---------- Reading ----------

const mine = (userId: string) => ({ user: new mongoose.Types.ObjectId(userId), deletedAt: null });

/** Products and orders can be deleted later. Then there is no page to open any more. */
const views = async (docs: Doc[]): Promise<BeforeJson<Contract>[]> => {
  const idsOf = (ids: (Id | undefined)[]) => [...new Map(ids.flatMap((id) => (id ? [[String(id), id] as const] : []))).values()];
  const [products, orders] = await Promise.all(
    [
      { model: Product as unknown as mongoose.Model<unknown>, ids: idsOf(docs.map((d) => d.product)) },
      { model: Order as unknown as mongoose.Model<unknown>, ids: idsOf(docs.map((d) => d.order)) },
    ].map(async ({ model, ids }) => new Set(ids.length ? (await model.distinct('_id', { _id: { $in: ids } })).map(String) : [])),
  );
  return docs.map((d) => {
    const gone = Boolean((d.product && !products.has(String(d.product))) || (d.order && !orders.has(String(d.order))));
    return {
      id: String(d._id),
      type: d.type,
      category: d.category,
      title: d.title,
      message: d.message,
      isRead: d.readAt !== null,
      readAt: d.readAt,
      createdAt: d.createdAt,
      order: d.order ? { id: String(d.order), orderNumber: d.orderNumber ?? '' } : null,
      productId: d.product ? String(d.product) : null,
      link: gone ? null : (d.link ?? null),
      gone,
      details: d.details && Object.keys(d.details).length ? d.details : null,
      priceDrop:
        d.previousPrice != null && d.currentPrice != null && d.discountPercentage != null
          ? { previousPrice: d.previousPrice, currentPrice: d.currentPrice, discountPercentage: d.discountPercentage }
          : null,
      stockQuantity: d.stockQuantity ?? null,
    };
  });
};

const unreadCount = (userId: string) => Notification.countDocuments({ ...mine(userId), readAt: null });

export const listNotifications = async (userId: string, { status, category, search, sort, from, to, page, limit }: NotificationFilters) => {
  const words = search.replace(/^#/, '').trim();
  const days = betweenDays(from, to);
  const filter = {
    ...mine(userId),
    ...(days && { createdAt: days }),
    ...(status === 'unread' && { readAt: null }),
    ...(status === 'read' && { readAt: { $ne: null } }),
    ...(category !== 'all' && { category }),
    ...(search && {
      $or: [
        { title: containing(search) },
        { message: containing(search) },
        ...(words ? [{ orderNumber: containing(words) }] : []),
        ...(OBJECT_ID_RE.test(words) ? [{ order: new mongoose.Types.ObjectId(words) }] : []),
      ],
    }),
  };
  const direction = sort === 'oldest' ? 1 : -1;
  const [docs, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: direction, _id: direction }).skip(skipFor({ page, limit })).limit(limit).lean(),
    Notification.countDocuments(filter),
  ]);
  return { notifications: await views(docs as unknown as Doc[]), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** How many are unread, and the newest one, read or not. */
export const unreadSummary = async (userId: string) => {
  const [unread, latest] = await Promise.all([
    unreadCount(userId),
    Notification.findOne(mine(userId)).sort({ createdAt: -1, _id: -1 }).lean(),
  ]);
  return { unread, latest: latest ? (await views([latest as unknown as Doc]))[0] : null };
};

export const notificationStats = async (userId: string): Promise<NotificationStats> => {
  const rows = await Notification.aggregate<{ _id: NotificationCategory; total: number; unread: number; today: number }>([
    { $match: mine(userId) },
    {
      $group: {
        _id: '$category',
        total: { $sum: 1 },
        unread: { $sum: { $cond: [{ $eq: ['$readAt', null] }, 1, 0] } },
        today: { $sum: { $cond: [{ $gte: ['$createdAt', new Date(today())] }, 1, 0] } },
      },
    },
  ]);
  const sum = (field: 'total' | 'unread' | 'today') => rows.reduce((n, r) => n + r[field], 0);
  return {
    total: sum('total'),
    unread: sum('unread'),
    read: sum('total') - sum('unread'),
    today: sum('today'),
    byCategory: Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, rows.find((r) => r._id === c)?.total ?? 0])) as NotificationStats['byCategory'],
  };
};

// ---------- Changing ----------

/** null when this account has no such notification. Reading one twice keeps the first time. */
export const setRead = async (userId: string, id: string, read: boolean) => {
  const one = { ...mine(userId), _id: id };
  await Notification.updateOne({ ...one, readAt: read ? null : { $ne: null } }, { $set: { readAt: read ? new Date() : null } });
  const doc = (await Notification.findOne(one).lean()) as unknown as Doc | null;
  return doc && { notification: (await views([doc]))[0], unread: pushCount(userId, await unreadCount(userId)) };
};

/**
 * Marks read the notifications whose key starts with `keyPrefix`, e.g. "chat:<id>:" once the conversation they
 * are about was read. Never throws. Returns the new unread count, or null when nothing changed.
 */
export const readNotificationsAbout = async (userId: string, keyPrefix: string) => {
  try {
    const { modifiedCount } = await Notification.updateMany(
      { ...mine(userId), readAt: null, key: { $regex: `^${keyPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } },
      { $set: { readAt: new Date() } },
    );
    return modifiedCount ? pushCount(userId, await unreadCount(userId)) : null;
  } catch (err) {
    console.error('[notifications] not marked read:', (err as Error).message);
    return null;
  }
};

/** `only`: just these, e.g. one type. */
export const markAllRead = async (userId: string, only: Record<string, unknown> = {}) => {
  const { modifiedCount } = await Notification.updateMany({ ...only, ...mine(userId), readAt: null }, { $set: { readAt: new Date() } });
  return { updated: modifiedCount, unread: pushCount(userId, await unreadCount(userId)) };
};

/** null when this account has no such notification. */
export const deleteNotification = async (userId: string, id: string) => {
  const { modifiedCount } = await Notification.updateOne({ ...mine(userId), _id: id }, { $set: { deletedAt: new Date() } });
  return modifiedCount ? { unread: pushCount(userId, await unreadCount(userId)) } : null;
};

export const clearNotifications = async (userId: string) => {
  const { modifiedCount } = await Notification.updateMany(mine(userId), { $set: { deletedAt: new Date() } });
  return { deleted: modifiedCount, unread: pushCount(userId, await unreadCount(userId)) };
};
