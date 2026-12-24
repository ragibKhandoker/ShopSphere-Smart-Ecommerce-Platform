import type { AdminUser, AdminUserDetail, AdminUserStats, ClosureDependency, UserAuditEntry, UserRole } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { phoneLookupKey } from '../config/dataEncryption.ts';
import AdminAuditLog from '../models/AdminAuditLog.ts';
import Order from '../models/Order.ts';
import RefreshToken from '../models/RefreshToken.ts';
import Review from '../models/Review.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { betweenDays, DAY_MS, today } from '../utils/days.ts';
import type { UserFilters } from '../validators/adminUserValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { removeAccount, type AccountLike } from './accountClosure.ts';
import { lookupHash } from './dataEncryption.ts';
import { escapeRegex } from './productListing.ts';
import { liveTokens, revokeAllSessions } from './sessionService.ts';

// Admin user management (/api/v1/admin/users, docs/USER_MANAGEMENT.md).
//
// Blocking uses the switch every sign-in path already checks: User.isActive. A blocked account can't sign in
// (password, Google, two-step code), refresh its token or use one it still holds (authMiddleware reads the
// account on every request), and its open sessions and live connections are ended at once.
// Each block and unblock is written to AdminAuditLog. Nothing here ever returns a password, token or code.

type Id = mongoose.Types.ObjectId;

interface UserDoc {
  _id: Id;
  name: string;
  email: string;
  phone?: string;
  avatar?: string;
  role: UserRole;
  isActive?: boolean;
  isEmailVerified?: boolean;
  createdAt: Date;
  lastLoginAt?: Date | null;
  blockedAt?: Date | null;
  blockedBy?: Id | null;
  blockReason?: string;
  seller?: { shopName?: string; slug?: string; status?: 'pending' | 'approved' | 'rejected' };
}

/** Only what the list shows: never the password, codes or tokens. */
const LIST_FIELDS = 'name email phone avatar role isActive isEmailVerified createdAt lastLoginAt seller.shopName';
const DETAIL_FIELDS = `${LIST_FIELDS} seller.slug seller.status +blockedAt +blockedBy +blockReason`;

const oid = (id: string) => new mongoose.Types.ObjectId(id);

const row = (u: UserDoc): BeforeJson<AdminUser> => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  phone: u.phone ?? '',
  avatar: u.avatar ?? '',
  role: u.role,
  status: u.isActive === false ? 'blocked' : 'active',
  isEmailVerified: u.isEmailVerified === true,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt ?? null,
  shopName: u.role === 'seller' ? (u.seller?.shopName ?? null) : null,
});

// ---------- The list ----------

const blocked = { isActive: false };
const active = { isActive: { $ne: false } };

/** The database condition for the filters. Every value has been checked by the validator. */
const filterFor = ({ search, status, role, registered, from, to, lastLogin }: UserFilters, now = Date.now()) => {
  // Deleted accounts (services/accountClosure.ts) are anonymous records, not users any more.
  const and: Record<string, unknown>[] = [{ deletedAt: null }];
  if (status !== 'all') and.push(status === 'blocked' ? blocked : active);
  if (role !== 'all') and.push({ role });

  const since = (days: number) => new Date(today() - (days - 1) * DAY_MS);
  if (registered === 'today') and.push({ createdAt: { $gte: new Date(today()) } });
  else if (registered === '7d') and.push({ createdAt: { $gte: since(7) } });
  else if (registered === '30d') and.push({ createdAt: { $gte: since(30) } });
  else if (registered === '90d') and.push({ createdAt: { $gte: since(90) } });
  else if (registered === 'custom') {
    const days = betweenDays(from, to);
    if (days) and.push({ createdAt: days });
  }

  const ago = (days: number) => new Date(now - days * DAY_MS);
  if (lastLogin === 'recent') and.push({ lastLoginAt: { $gte: ago(7) } });
  else if (lastLogin === 'inactive7') and.push({ lastLoginAt: { $lt: ago(7) } });
  else if (lastLogin === 'inactive30') and.push({ lastLoginAt: { $lt: ago(30) } });
  else if (lastLogin === 'never') and.push({ lastLoginAt: null });

  if (search) {
    // Text is matched as text: regex characters in it mean nothing.
    const words = new RegExp(escapeRegex(search), 'i');
    const any: Record<string, unknown>[] = [{ name: words }, { email: words }];
    // Phone numbers are encrypted, so they are found by the whole number, through its keyed hash
    // (docs/DATA_ENCRYPTION_MIGRATION.md): 01712-345678, +880 1712 345678 and 01712345678 all match.
    const digits = search.replace(/[\s().+-]/g, '');
    const phoneKey = /^\d+$/.test(digits) ? phoneLookupKey(digits) : null;
    if (phoneKey) any.push({ phoneLookup: lookupHash(phoneKey) });
    const hex = search.replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{24}$/.test(hex)) any.push({ _id: oid(hex) });
    // The list shows the last 8 characters of the id: those find it too.
    else if (/^[0-9a-f]{6,23}$/.test(hex)) any.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${hex}$` } } });
    and.push({ $or: any });
  }
  return { $and: and };
};

const SORTS = {
  name: 'name',
  createdAt: 'createdAt',
  lastLoginAt: 'lastLoginAt',
  id: '_id',
} as const;

export const listUsers = async (filters: UserFilters) => {
  const { sortBy, sortOrder, page, limit } = filters;
  const query = filterFor(filters);
  const direction = sortOrder === 'asc' ? 1 : -1;
  const sort: Record<string, 1 | -1> = { [SORTS[sortBy]]: direction };
  // The same order every time for equal values, so pages never repeat or skip anyone.
  if (sortBy !== 'id') sort._id = direction;
  const [docs, total] = await Promise.all([
    User.find(query)
      .select(LIST_FIELDS)
      .sort(sort)
      .collation(sortBy === 'name' ? { locale: 'en', strength: 2 } : { locale: 'simple' })
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .lean() as unknown as Promise<UserDoc[]>,
    User.countDocuments(query),
  ]);
  return { users: docs.map(row), total, page, pages: Math.ceil(total / limit) };
};

export const userStats = async (): Promise<AdminUserStats> => {
  const since = new Date(today() - 29 * DAY_MS);
  const [row] = (await User.aggregate([
    { $match: { deletedAt: null } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        blocked: { $sum: { $cond: [{ $eq: ['$isActive', false] }, 1, 0] } },
        newLast30Days: { $sum: { $cond: [{ $gte: ['$createdAt', since] }, 1, 0] } },
        customer: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
        seller: { $sum: { $cond: [{ $eq: ['$role', 'seller'] }, 1, 0] } },
        admin: { $sum: { $cond: [{ $eq: ['$role', 'admin'] }, 1, 0] } },
      },
    },
  ])) as { total: number; blocked: number; newLast30Days: number; customer: number; seller: number; admin: number }[];
  const r = row ?? { total: 0, blocked: 0, newLast30Days: 0, customer: 0, seller: 0, admin: 0 };
  return {
    total: r.total,
    active: r.total - r.blocked,
    blocked: r.blocked,
    newLast30Days: r.newLast30Days,
    byRole: { customer: r.customer, seller: r.seller, admin: r.admin },
  };
};

// ---------- One account ----------

/** An admin may block and unblock customers and sellers, never themselves or another admin. */
const mayChange = (adminId: string, user: Pick<UserDoc, '_id' | 'role'>) => String(user._id) !== adminId && user.role !== 'admin';

const history = async (userId: Id): Promise<BeforeJson<UserAuditEntry>[]> => {
  const entries = (await AdminAuditLog.find({ target: userId }).sort({ createdAt: -1 }).limit(20).lean()) as unknown as {
    _id: Id;
    admin: Id;
    action: 'block' | 'unblock';
    reason?: string;
    createdAt: Date;
  }[];
  const admins = new Map(
    ((await User.find({ _id: { $in: [...new Set(entries.map((e) => String(e.admin)))] } }).select('name email').lean()) as unknown as UserDoc[]).map(
      (a) => [String(a._id), a],
    ),
  );
  return entries.map((e) => {
    const admin = admins.get(String(e.admin));
    return {
      id: String(e._id),
      action: e.action,
      reason: e.reason ?? '',
      admin: admin ? { id: String(admin._id), name: admin.name, email: admin.email } : null,
      createdAt: e.createdAt,
    };
  });
};

export const getUser = async (adminId: string, id: string): Promise<BeforeJson<AdminUserDetail> | null> => {
  const user = (await User.findOne({ _id: id, deletedAt: null }).select(DETAIL_FIELDS).lean()) as UserDoc | null;
  if (!user) return null;
  const counted = { user: user._id, status: { $ne: 'cancelled' } };
  const [orders, spentRows, reviews, activeSessions, recent, entries, blocker] = await Promise.all([
    Order.countDocuments({ user: user._id }),
    Order.aggregate([{ $match: counted }, { $group: { _id: null, spent: { $sum: '$total' } } }]) as Promise<{ spent: number }[]>,
    Review.countDocuments({ user: user._id }),
    RefreshToken.distinct('family', liveTokens(String(user._id)) as never).then((f) => f.length),
    Order.find({ user: user._id }).sort({ createdAt: -1 }).limit(5).select('orderNumber status total createdAt').lean() as unknown as Promise<
      { _id: Id; orderNumber: string; status: string; total: number; createdAt: Date }[]
    >,
    history(user._id),
    user.blockedBy ? (User.findById(user.blockedBy).select('name').lean() as unknown as Promise<UserDoc | null>) : Promise.resolve(null),
  ]);
  const isBlocked = user.isActive === false;
  return {
    ...row(user),
    block: isBlocked
      ? { at: user.blockedAt ?? null, reason: user.blockReason ?? '', by: blocker ? { id: String(blocker._id), name: blocker.name } : null }
      : null,
    seller:
      user.role === 'seller' && user.seller?.shopName
        ? { shopName: user.seller.shopName, slug: user.seller.slug ?? '', status: user.seller.status ?? 'pending' }
        : null,
    activity: {
      orders,
      spent: spentRows[0]?.spent ?? 0,
      reviews,
      activeSessions,
      recentOrders: recent.map((o) => ({ id: String(o._id), orderNumber: o.orderNumber, status: o.status, total: o.total, createdAt: o.createdAt })),
    },
    history: entries,
    canChangeStatus: mayChange(adminId, user),
  };
};

// ---------- Blocking ----------

export type StatusChange = { ok: true; user: BeforeJson<AdminUserDetail>; sessionsEnded: number } | { ok: false; problem: 'not_found' | 'self' | 'admin' | 'unchanged' };

/** Why this admin may not change this account; null when they may. */
const refuse = async (adminId: string, id: string): Promise<'not_found' | 'self' | 'admin' | null> => {
  const user = (await User.findOne({ _id: id, deletedAt: null }).select('role').lean()) as Pick<UserDoc, '_id' | 'role'> | null;
  if (!user) return 'not_found';
  if (id === adminId) return 'self';
  if (user.role === 'admin') return 'admin';
  return null;
};

export const blockUser = async (adminId: string, id: string, reason: string): Promise<StatusChange> => {
  const problem = await refuse(adminId, id);
  if (problem) return { ok: false, problem };
  // Only an active one changes, so two clicks at once write one log entry.
  const changed = await User.updateOne(
    { _id: oid(id), isActive: { $ne: false }, role: { $ne: 'admin' } },
    { $set: { isActive: false, blockedAt: new Date(), blockedBy: oid(adminId), blockReason: reason } },
  );
  if (!changed.modifiedCount) return { ok: false, problem: 'unchanged' };
  // Signed out everywhere, and its live connections closed. Its access tokens already stop working:
  // authMiddleware reads isActive on every request.
  const sessionsEnded = await revokeAllSessions(id, 'account_disabled');
  await AdminAuditLog.create({ admin: oid(adminId), target: oid(id), action: 'block', reason, sessionsEnded });
  return { ok: true, user: (await getUser(adminId, id))!, sessionsEnded };
};

/** The account can sign in again, normally. No session comes back: the user signs in themselves. */
export const unblockUser = async (adminId: string, id: string): Promise<StatusChange> => {
  const problem = await refuse(adminId, id);
  if (problem) return { ok: false, problem };
  const changed = await User.updateOne(
    { _id: oid(id), isActive: false },
    { $set: { isActive: true }, $unset: { blockedAt: 1, blockedBy: 1, blockReason: 1 } },
  );
  if (!changed.modifiedCount) return { ok: false, problem: 'unchanged' };
  await AdminAuditLog.create({ admin: oid(adminId), target: oid(id), action: 'unblock' });
  return { ok: true, user: (await getUser(adminId, id))!, sessionsEnded: 0 };
};

// ---------- Removing ----------

export type Removal =
  | { ok: true; completed: boolean; role: UserRole }
  | { ok: false; problem: 'not_found' | 'self' | 'admin' }
  | { ok: false; problem: 'unsettled'; dependencies: ClosureDependency[] };

/**
 * Deletes the account for good (services/accountClosure.ts), so its email address can register again as a new
 * user. Blocking keeps the account, and with it the address: a blocked person can't simply sign up again.
 */
export const removeUser = async (adminId: string, id: string): Promise<Removal> => {
  const problem = await refuse(adminId, id);
  if (problem) return { ok: false, problem };
  const user = (await User.findOne({ _id: id, deletedAt: null }).select('name email role').lean()) as (AccountLike & { role: UserRole }) | null;
  if (!user) return { ok: false, problem: 'not_found' };
  const result = await removeAccount(user, adminId);
  if (!result.ok) return { ok: false, problem: 'unsettled', dependencies: result.dependencies };
  return { ok: true, completed: result.completed, role: user.role };
};

// ---------- Older accounts ----------

/**
 * Accounts from before sign-ins were recorded: their last sign-in from the sessions still stored. Runs on start;
 * only accounts without the field are looked at, so it does nothing the second time.
 */
export const backfillLastLogins = async () => {
  const missing = await User.find({ lastLoginAt: { $exists: false } }).select('_id').limit(50_000).lean();
  if (!missing.length) return 0;
  const ids = missing.map((u) => u._id);
  const latest = (await RefreshToken.aggregate([
    { $match: { user: { $in: ids } } },
    { $group: { _id: '$user', at: { $max: '$sessionStartedAt' } } },
  ])) as { _id: Id; at: Date }[];
  const known = new Map(latest.map((l) => [String(l._id), l.at]));
  await User.bulkWrite(
    ids.map((_id) => ({ updateOne: { filter: { _id, lastLoginAt: { $exists: false } }, update: { $set: { lastLoginAt: known.get(String(_id)) ?? null } } } })),
  );
  return latest.length;
};
