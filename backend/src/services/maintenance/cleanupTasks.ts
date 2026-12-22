// What each data clean-up task finds and removes (docs/DATABASE_MAINTENANCE.md). Every task works in two modes:
//   preview   counts and samples only: nothing is changed;
//   execute   removes what matches the same rules, looked up again at that moment, in batches of BATCH.
// Only data that exists in ShopSphere has a task, and the rules keep what history needs: orders, payments, coupons
// in use, unread notifications, active sessions and valid codes are never matched.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { CleanupTarget, CleanupTaskId } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MAINTENANCE_COLLECTIONS } from '../../config/databaseMaintenance.ts';
import { uploadConfig } from '../../config/uploadConfig.ts';
import Cart from '../../models/Cart.ts';
import Coupon from '../../models/Coupon.ts';
import EmailVerification from '../../models/EmailVerification.ts';
import Notification from '../../models/Notification.ts';
import PasswordReset from '../../models/PasswordReset.ts';
import PendingRegistration from '../../models/PendingRegistration.ts';
import Product from '../../models/Product.js';
import RefreshToken from '../../models/RefreshToken.ts';
import TwoFactorChallenge from '../../models/TwoFactorChallenge.ts';
import UnknownSignIn from '../../models/UnknownSignIn.ts';
import User from '../../models/User.js';
import Wishlist from '../../models/Wishlist.ts';
import { localImagePath } from '../imageStorage.ts';

export const BATCH = 500;
const DAY = 86_400_000;

export interface TaskContext {
  execute: boolean;
  retentionDays: number | null;
  now: Date;
  /** Called between batches: progress, and the lock's heartbeat. */
  onProgress: (step: string) => Promise<void>;
}

export interface TaskResult {
  targets: CleanupTarget[];
  errors: string[];
  risks: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModel = mongoose.Model<any, any, any, any, any, any, any>;

const target = (t: Partial<CleanupTarget> & Pick<CleanupTarget, 'target' | 'label'>): CleanupTarget => ({
  scanned: 0,
  eligible: 0,
  excluded: 0,
  excludedReason: null,
  deleted: 0,
  estimatedBytes: null,
  samples: [],
  ...t,
});

/** Average stored size of a document, when the server tells it. */
const avgObjSize = async (model: AnyModel): Promise<number | null> => {
  try {
    const [stats] = await model.aggregate([{ $collStats: { storageStats: {} } }, { $project: { avg: '$storageStats.avgObjSize' } }]);
    return typeof stats?.avg === 'number' ? stats.avg : null;
  } catch {
    return null;
  }
};

const pause = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Documents matching `filter` in one collection: counted (preview) or deleted in batches (execute). Each batch is
 * deleted with the filter again, so a document that stopped matching in the meantime (a session renewed) stays.
 */
const byFilter = async (
  model: AnyModel,
  label: string,
  filter: Record<string, unknown>,
  ctx: TaskContext,
  excluded?: { filter: Record<string, unknown>; reason: string },
): Promise<CleanupTarget> => {
  const [scanned, eligible, avg, samples, kept] = await Promise.all([
    model.estimatedDocumentCount(),
    model.countDocuments(filter),
    avgObjSize(model),
    model.find(filter).select('_id').limit(5).lean(),
    excluded ? model.countDocuments(excluded.filter) : Promise.resolve(0),
  ]);
  let deleted = 0;
  if (ctx.execute && eligible > 0) {
    for (;;) {
      const ids = (await model.find(filter).select('_id').limit(BATCH).lean()).map((d: { _id: unknown }) => d._id);
      if (!ids.length) break;
      const res = await model.deleteMany({ ...filter, _id: { $in: ids } });
      deleted += res.deletedCount ?? 0;
      await ctx.onProgress(`${label}: ${deleted} removed`);
      if (ids.length < BATCH || (res.deletedCount ?? 0) === 0) break;
      await pause();
    }
  }
  return target({
    target: model.collection.collectionName,
    label,
    scanned,
    eligible,
    excluded: kept,
    excludedReason: kept ? excluded!.reason : null,
    deleted,
    estimatedBytes: avg ? Math.round(avg * eligible) : null,
    samples: samples.map((s: { _id: unknown }) => String(s._id)),
  });
};

// ---------- Authentication ----------

const expiredSessions = async (ctx: TaskContext): Promise<TaskResult> => ({
  targets: [
    await byFilter(RefreshToken, 'Expired sign-in sessions', { expiresAt: { $lt: ctx.now } }, ctx, {
      filter: { expiresAt: { $gte: ctx.now } },
      reason: 'Not expired yet: active or recently rotated sessions are kept',
    }),
  ],
  errors: [],
  risks: ['None: only sessions past their expiry time, which can no longer sign anyone in.'],
});

const expiredTokens = async (ctx: TaskContext): Promise<TaskResult> => {
  const expired = { expiresAt: { $lt: ctx.now } };
  const valid = { filter: { expiresAt: { $gte: ctx.now } }, reason: 'Still valid' };
  const targets = [];
  for (const [model, label] of [
    [PasswordReset, 'Expired password-reset links'],
    [EmailVerification, 'Expired email codes'],
    [TwoFactorChallenge, 'Expired two-step sign-in challenges'],
    [PendingRegistration, 'Expired unfinished sign-ups'],
    [UnknownSignIn, 'Expired unknown sign-in markers'],
  ] as [AnyModel, string][]) {
    targets.push(await byFilter(model, label, expired, ctx, valid));
  }
  return { targets, errors: [], risks: ['None: only codes and links past their expiry time, which no longer work.'] };
};

// ---------- Notifications ----------

const PROTECTED_CATEGORIES = ['orders', 'payments'];
const PROTECTED_TYPES = ['security_alert', 'data_export'];

const oldReadNotifications = async (ctx: TaskContext): Promise<TaskResult> => {
  const cutoff = new Date(ctx.now.getTime() - (ctx.retentionDays ?? 90) * DAY);
  const filter = {
    readAt: { $ne: null, $lt: cutoff },
    deletedAt: null,
    category: { $nin: PROTECTED_CATEGORIES },
    type: { $nin: PROTECTED_TYPES },
  };
  const kept = {
    filter: {
      deletedAt: null,
      createdAt: { $lt: cutoff },
      $or: [{ readAt: null }, { category: { $in: PROTECTED_CATEGORIES } }, { type: { $in: PROTECTED_TYPES } }],
    },
    reason: 'Unread, or an order, payment, security or data-export notice: always kept',
  };
  return {
    targets: [await byFilter(Notification, `Read more than ${ctx.retentionDays} days ago`, filter, ctx, kept)],
    errors: [],
    risks: ['Customers no longer see these old, read notices in their inbox. Order history itself is not affected.'],
  };
};

// ---------- Orphaned references ----------

/** Of these ids, those with no document in `model`. Looked up in chunks. */
const missingIds = async (model: AnyModel, ids: unknown[]): Promise<mongoose.Types.ObjectId[]> => {
  const missing: mongoose.Types.ObjectId[] = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000) as mongoose.Types.ObjectId[];
    const found = new Set((await model.find({ _id: { $in: chunk } }).select('_id').lean()).map((d: { _id: unknown }) => String(d._id)));
    for (const id of chunk) if (!found.has(String(id))) missing.push(id);
  }
  return missing;
};

/**
 * Wishlist and cart lines for products that don't exist, and the lists of accounts that don't exist. Before
 * removing, every "missing" product and account is looked up again: one that came back (a slow write, a restore)
 * stays. Only the lines go, never the rest of the list.
 */
const orphanedItems = async (model: AnyModel, label: string, listLabel: string, ctx: TaskContext): Promise<TaskResult> => {
  const collection = model.collection.collectionName;
  const [counts] = await model.aggregate([{ $group: { _id: null, lists: { $sum: 1 }, items: { $sum: { $size: '$items' } } } }]);
  let products = await missingIds(Product, await model.distinct('items.productId'));
  let users = await missingIds(User, await model.distinct('userId'));
  const countLines = async (ids: mongoose.Types.ObjectId[]) => {
    if (!ids.length) return 0;
    const [r] = await model.aggregate([{ $unwind: '$items' }, { $match: { 'items.productId': { $in: ids } } }, { $count: 'n' }]);
    return r?.n ?? 0;
  };
  const lines = await countLines(products);
  const lists = users.length ? await model.countDocuments({ userId: { $in: users } }) : 0;

  let removedLines = 0;
  let removedLists = 0;
  if (ctx.execute) {
    // Looked up again just before: never remove because of a moment's inconsistency.
    products = await missingIds(Product, products);
    users = await missingIds(User, users);
    for (let i = 0; i < products.length; i += 200) {
      const chunk = products.slice(i, i + 200);
      const before = await countLines(chunk);
      await model.updateMany({ 'items.productId': { $in: chunk } }, { $pull: { items: { productId: { $in: chunk } } } });
      removedLines += before - (await countLines(chunk));
      await ctx.onProgress(`${label}: ${removedLines} lines removed`);
    }
    if (users.length) removedLists = (await model.deleteMany({ userId: { $in: users } })).deletedCount ?? 0;
  }
  return {
    targets: [
      target({
        target: collection,
        label: `${label} for deleted products`,
        scanned: counts?.items ?? 0,
        eligible: lines,
        deleted: removedLines,
        samples: products.slice(0, 5).map((id) => `product ${id}`),
      }),
      target({
        target: collection,
        label: listLabel,
        scanned: counts?.lists ?? 0,
        eligible: lists,
        deleted: removedLists,
        samples: users.slice(0, 5).map((id) => `account ${id}`),
      }),
    ],
    errors: [],
    risks: ['Removed lines only pointed to products that no longer exist; customers couldn’t buy them anyway.'],
  };
};

// ---------- Files ----------

/** Collections that never hold photo addresses (analytics, logs, sessions, photo bytes): not read by the scan. */
const NO_PHOTO_REFERENCES = new Set<string>([
  ...MAINTENANCE_COLLECTIONS,
  'auditlogs',
  'adminauditlogs',
  'productviews',
  'productinteractions',
  'productengagements',
  'producteventseens',
  'searchevents',
  'searchanalytics',
  'searchclaims',
  'recentsearches',
  'ratelimithits',
  'storevisits',
  'wishlistevents',
  'cspviolations',
  'refreshtokens',
  'profilephotos',
  'unknownsignins',
  'consentrecords',
]);

const UUID_FILE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)/g;

/**
 * Which of these file names any document still mentions. Reads every collection that could hold a photo address
 * (products, categories, brands, stores, campaigns, orders, banners, emails waiting...), not just known fields, so
 * a new place that stores photos is still covered.
 */
const referencedFiles = async (names: Set<string>, onProgress: TaskContext['onProgress']) => {
  const found = new Set<string>();
  if (!names.size) return found;
  const db = mongoose.connection.db!;
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !NO_PHOTO_REFERENCES.has(n) && !n.startsWith('system.') && !n.startsWith('__restore_'));
  for (const name of collections) {
    const cursor = db.collection(name).find({}, { batchSize: 500 });
    let n = 0;
    for await (const doc of cursor) {
      for (const match of JSON.stringify(doc).matchAll(UUID_FILE)) if (names.has(match[0])) found.add(match[0]);
      if (++n % 2000 === 0) await onProgress(`Checking ${name} for photo references`);
      if (found.size === names.size) return found;
    }
  }
  return found;
};

const orphanedLocalUploads = async (ctx: TaskContext): Promise<TaskResult> => {
  const dir = uploadConfig().localDir;
  const label = 'Photo files nothing refers to';
  let entries: string[] = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return {
      targets: [target({ target: 'uploads/products', label, excludedReason: 'No local photo folder on this server' })],
      errors: [],
      risks: ['Nothing to do: photos are stored on Cloudinary, or no photo was ever saved locally.'],
    };
  }
  const cutoff = ctx.now.getTime() - (ctx.retentionDays ?? 7) * DAY;
  const old = new Map<string, number>();
  let recent = 0;
  let scanned = 0;
  for (const name of entries) {
    // Only names this app created, directly in the folder (localImagePath refuses anything else).
    const file = localImagePath(name);
    if (!file) continue;
    scanned += 1;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    if (stat.mtimeMs < cutoff) old.set(name, stat.size);
    else recent += 1;
  }
  await ctx.onProgress(`Checking ${old.size} old files against the database`);
  const used = await referencedFiles(new Set(old.keys()), ctx.onProgress);
  const orphans = [...old.keys()].filter((n) => !used.has(n));
  let deleted = 0;
  const errors: string[] = [];
  if (ctx.execute) {
    for (const name of orphans) {
      const file = localImagePath(name);
      if (!file || path.dirname(file) !== dir) continue;
      try {
        await fs.rm(file, { force: true });
        deleted += 1;
      } catch (err) {
        errors.push(`${name}: ${(err as NodeJS.ErrnoException).code ?? 'could not be removed'}`);
      }
      if (deleted % 100 === 0) await ctx.onProgress(`${deleted} files removed`);
    }
  }
  return {
    targets: [
      target({
        target: 'uploads/products',
        label,
        scanned,
        eligible: orphans.length,
        excluded: used.size + recent,
        excludedReason: used.size + recent ? `${used.size} still used by a product, category, brand, store, campaign or order; ${recent} newer than ${ctx.retentionDays} days` : null,
        deleted,
        estimatedBytes: orphans.reduce((sum, n) => sum + (old.get(n) ?? 0), 0),
        samples: orphans.slice(0, 5),
      }),
    ],
    errors,
    risks: ['A removed file is gone for good unless the uploads folder has its own backup (database backups don’t include photo files).'],
  };
};

// ---------- Promotions (report only) ----------

const expiredPromotions = async (ctx: TaskContext): Promise<TaskResult> => {
  const cutoff = new Date(ctx.now.getTime() - (ctx.retentionDays ?? 180) * DAY);
  const expired = { expiresAt: { $lt: cutoff } };
  const unused = { usedCount: 0, redeemedAt: { $exists: false }, redeemedOrder: { $exists: false } };
  const [personal, promo] = await Promise.all([
    byFilter(Coupon, 'Personal coupons expired and never used', { ...expired, ...unused, category: { $in: ['welcome', 'referral'] } }, { ...ctx, execute: false }, {
      filter: { ...expired, category: { $in: ['welcome', 'referral'] }, $or: [{ usedCount: { $gt: 0 } }, { redeemedAt: { $exists: true } }] },
      reason: 'Used: part of order history',
    }),
    byFilter(Coupon, 'Promo codes expired and never used', { ...expired, ...unused, category: 'promo' }, { ...ctx, execute: false }, {
      filter: { ...expired, category: 'promo', usedCount: { $gt: 0 } },
      reason: 'Used: part of order history',
    }),
  ]);
  return {
    targets: [personal, promo],
    errors: [],
    risks: [
      'Report only: nothing is deleted. Welcome coupons are one per account (deleting one could let a new one be issued), referral coupons belong to referral history, and promo codes to the promotions page.',
    ],
  };
};

export const TASK_RUNNERS: Record<CleanupTaskId, (ctx: TaskContext) => Promise<TaskResult>> = {
  expired_sessions: expiredSessions,
  expired_tokens: expiredTokens,
  old_read_notifications: oldReadNotifications,
  orphaned_wishlist_items: (ctx) => orphanedItems(Wishlist, 'Wishlist entries', 'Wishlists of deleted accounts', ctx),
  orphaned_cart_items: (ctx) => orphanedItems(Cart, 'Cart lines', 'Carts of deleted accounts', ctx),
  orphaned_local_uploads: orphanedLocalUploads,
  expired_promotions: expiredPromotions,
};
