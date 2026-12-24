import type {
  AuditAction,
  AuditCategory,
  AuditLogEntry,
  AuditLogStats,
  AuditSeverity,
  AuditStatus,
  MyActivityEntry,
} from '@shopsphere/shared';
import type { Request } from 'express';
import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { betweenDays, DAY_MS } from '../utils/days.ts';
import { intFromEnv } from '../utils/otp.ts';
import { describeDevice } from '../utils/userAgent.ts';
import type { AuditLogFilters, MyActivityFilters } from '../validators/auditLogValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { plainIp } from './ipLocation.ts';
import { escapeRegex } from './productListing.ts';

// The audit log and security events (docs/AUDIT_LOG.md).
//
//   recordAudit()     writes one record. Never throws and never fails the request that caused it.
//                     Who, the IP address and the browser come from the server's own view of the request
//                     (req.user set by authMiddleware, req.ip behind the trusted proxy setting), never
//                     from anything the client sends.
//   the rest          reading it: the admin page, a user's own activity, retention and redaction.
//
// Records are never changed or deleted through the app (models/AuditLog.ts).

type Id = mongoose.Types.ObjectId | string;

/** Who an event is about, when it isn't the signed-in user (a sign-in, a password reset). */
export interface AuditActor {
  _id?: unknown;
  id?: string | null;
  // unknown: the User model is plain JS. Only text is used.
  name?: unknown;
  email?: unknown;
}

export type AuditMetadata = Record<string, unknown>;

export interface AuditEvent {
  action: AuditAction;
  category: AuditCategory;
  status?: AuditStatus;
  severity?: AuditSeverity;
  description: string;
  /** Who it is about. Without it: the signed-in user (req.user), or nobody. */
  actor?: AuditActor | null;
  resourceType?: string;
  resourceId?: Id | null;
  metadata?: AuditMetadata;
}

export interface AuditOptions {
  /**
   * An event that must not get lost (password and role changes, deletions, admin actions): tried again
   * once if the database refuses it. The caller awaits it.
   */
  critical?: boolean;
  /**
   * Noisy events (refused tokens, forbidden pages): the same key again within this many ms is not
   * recorded again, so a script hammering the API can't fill the log.
   */
  throttleKey?: string;
  throttleMs?: number;
}

// ---------- Cleaning what is saved ----------

/** Keys never saved in metadata, whatever the caller passes. */
const SECRET_KEY = /pass(word|wd)?|pwd|token|otp|secret|cvv|cvc|card|iban|account.?number|authori[sz]ation|cookie|hash|jwt|api.?key|private.?key|credential|^pin$|code$/i;
const MAX_KEYS = 20;
const MAX_TEXT = 300;
/** A JWT, a long hex or base64 run: dropped even under an innocent key. */
const LOOKS_SECRET = /^ey[\w-]{10,}\.[\w-]{10,}\.|^[a-f0-9]{32,}$|^[A-Za-z0-9+/=_-]{40,}$/;
/** 13 to 19 digits, with spaces or dashes: a card number. */
const LOOKS_LIKE_CARD = /(?:\d[ -]?){13,19}/;

type SafeValue = string | number | boolean | null;

const safeValue = (value: unknown): SafeValue | undefined => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return String(value);
  if (typeof value === 'string') {
    const text = value.slice(0, MAX_TEXT);
    if (LOOKS_SECRET.test(text) || LOOKS_LIKE_CARD.test(text)) return undefined;
    return text;
  }
  if (Array.isArray(value)) {
    const items = value.map(safeValue).filter((v): v is SafeValue => v !== undefined);
    return items.length ? items.slice(0, 10).join(', ').slice(0, MAX_TEXT) : null;
  }
  // Nested objects are not kept: they are where request bodies and documents hide.
  return undefined;
};

/**
 * Metadata as it is saved: flat, at most 20 keys, short text, and nothing that names or looks like a
 * secret. Keys that could act as MongoDB operators ($…, dotted) are dropped too.
 */
export const sanitizeMetadata = (metadata: AuditMetadata | undefined): Record<string, SafeValue> => {
  const out: Record<string, SafeValue> = {};
  if (!metadata || typeof metadata !== 'object') return out;
  for (const [key, value] of Object.entries(metadata)) {
    if (Object.keys(out).length >= MAX_KEYS) break;
    if (!/^[A-Za-z][\w]{0,39}$/.test(key) || SECRET_KEY.test(key)) continue;
    const safe = safeValue(value);
    if (safe !== undefined) out[key] = safe;
  }
  return out;
};

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

// ---------- Writing ----------

const DEFAULT_SEVERITY: Partial<Record<AuditAction, AuditSeverity>> = {
  'auth.login_failed': 'low',
  'auth.two_factor_failed': 'low',
  'auth.multiple_failed_logins': 'medium',
  'auth.account_locked': 'high',
  'auth.password_changed': 'medium',
  'auth.password_reset_completed': 'medium',
  'auth.two_factor_disabled': 'medium',
  'user.email_changed': 'medium',
  'user.deactivated': 'medium',
  'user.deleted': 'medium',
  'user.removed': 'medium',
  'security.token_invalid': 'low',
  'security.unauthorized': 'low',
  'security.permission_denied': 'medium',
  'security.new_device_login': 'low',
  'security.unusual_ip_logins': 'high',
  'security.refresh_token_reused': 'high',
  'security.rate_limited': 'low',
};

/** When each throttle key was last recorded. Kept small: old keys are swept on the way. */
const lastSeen = new Map<string, number>();
const MAX_THROTTLE_KEYS = 5_000;

const throttled = (key: string, ms: number) => {
  const now = Date.now();
  const last = lastSeen.get(key);
  if (last !== undefined && now - last < ms) return true;
  if (lastSeen.size >= MAX_THROTTLE_KEYS) {
    for (const [k, at] of lastSeen) if (now - at >= ms) lastSeen.delete(k);
    if (lastSeen.size >= MAX_THROTTLE_KEYS) lastSeen.clear();
  }
  lastSeen.set(key, now);
  return false;
};

/** For tests. */
export const resetAuditThrottle = () => lastSeen.clear();

type RequestUser = { id: string } | undefined;

/** The person, with the name and email as they are now. */
const resolveActor = async (req: Request | null, actor: AuditActor | null | undefined) => {
  const id = actor ? (actor.id ?? (actor._id != null ? String(actor._id) : null)) : ((req as (Request & { user?: RequestUser }) | null)?.user?.id ?? null);
  if (!id || !mongoose.isValidObjectId(id)) {
    return { userId: null, userName: text(actor?.name, 120), userEmail: text(actor?.email, 254) };
  }
  let name = typeof actor?.name === 'string' ? actor.name : null;
  let email = typeof actor?.email === 'string' ? actor.email : null;
  if (name == null || email == null) {
    const found = (await User.findById(id).select('name email').lean()) as { name?: string; email?: string } | null;
    name ??= found?.name ?? '';
    email ??= found?.email ?? '';
  }
  return { userId: new mongoose.Types.ObjectId(id), userName: text(name, 120), userEmail: text(email, 254) };
};

/** The client as the server sees it: req.ip honours TRUST_PROXY (app.js), so X-Forwarded-For can't be faked. */
export const requestClient = (req: Request | null) => ({
  ipAddress: req ? plainIp(req.ip ?? '').slice(0, 64) : '',
  userAgent: req ? (req.get('user-agent') ?? '').slice(0, 300) : '',
});

const save = async (doc: Record<string, unknown>, critical: boolean) => {
  try {
    await AuditLog.create(doc);
  } catch (err) {
    if (critical) {
      try {
        await AuditLog.create(doc);
        return;
      } catch (again) {
        err = again;
      }
    }
    // Never the record itself: it may name a person.
    console.error(`[audit] ${String(doc.action)} not recorded:`, (err as Error).message);
  }
};

/**
 * Records an event. Resolves when it is saved (or given up on); never rejects. Await it for critical
 * events, or call it with `void` so the request doesn't wait.
 */
export const recordAudit = async (req: Request | null, event: AuditEvent, options: AuditOptions = {}): Promise<void> => {
  try {
    if (options.throttleKey && throttled(`${event.action}|${options.throttleKey}`, options.throttleMs ?? 60_000)) return;
    const who = await resolveActor(req, event.actor);
    await save(
      {
        ...who,
        action: event.action,
        category: event.category,
        status: event.status ?? 'SUCCESS',
        severity: event.severity ?? DEFAULT_SEVERITY[event.action] ?? 'info',
        description: text(event.description, 300),
        resourceType: text(event.resourceType, 40),
        resourceId: event.resourceId ? String(event.resourceId).slice(0, 64) : '',
        ...requestClient(req),
        metadata: sanitizeMetadata(event.metadata),
      },
      options.critical === true,
    );
  } catch (err) {
    console.error(`[audit] ${event.action} not recorded:`, (err as Error).message);
  }
};

/** recordAudit without waiting: for the many events where the reply must not be held up. */
export const audit = (req: Request | null, event: AuditEvent, options?: AuditOptions) => {
  void recordAudit(req, event, options);
};

/** createAuditLog: the name the spec uses. */
export const createAuditLog = recordAudit;

// ---------- Sign-in checks ----------

/** How many different IP addresses within a day make sign-ins look unusual. */
export const unusualIpThreshold = () => intFromEnv('AUDIT_UNUSUAL_IP_THRESHOLD', 4, 2, 50);

/**
 * After a successful sign-in: is this one of many different IP addresses within a day? Then a security
 * event is recorded (once an hour per account). Runs in the background, never throws.
 */
export const checkUnusualIps = async (req: Request, user: AuditActor) => {
  try {
    const id = user.id ?? (user._id != null ? String(user._id) : null);
    const ip = requestClient(req).ipAddress;
    if (!id || !ip || !mongoose.isValidObjectId(id)) return;
    const ips = (await AuditLog.distinct('ipAddress', {
      userId: new mongoose.Types.ObjectId(id),
      action: 'auth.login',
      createdAt: { $gte: new Date(Date.now() - DAY_MS) },
    })) as string[];
    const distinct = new Set([...ips.filter(Boolean), ip]);
    if (distinct.size < unusualIpThreshold()) return;
    await recordAudit(
      req,
      {
        action: 'security.unusual_ip_logins',
        category: 'security',
        status: 'WARNING',
        description: `Signed in from ${distinct.size} different IP addresses within 24 hours`,
        actor: user,
        resourceType: 'user',
        resourceId: id,
        metadata: { distinctIps: distinct.size, windowHours: 24 },
      },
      { throttleKey: id, throttleMs: 60 * 60_000 },
    );
  } catch (err) {
    console.error('[audit] Sign-in IP check failed:', (err as Error).message);
  }
};

// ---------- Reading ----------

interface AuditDoc {
  _id: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId | null;
  userName?: string;
  userEmail?: string;
  action: string;
  category: AuditCategory;
  description?: string;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  status: AuditStatus;
  severity?: AuditSeverity;
  metadata?: Record<string, unknown> | null;
  createdAt: Date;
}

const deviceName = (userAgent: string | undefined) => {
  if (!userAgent) return 'Unknown device';
  const d = describeDevice(userAgent);
  return `${d.browser} on ${d.os}`;
};

const view = (d: AuditDoc): BeforeJson<AuditLogEntry> => ({
  id: String(d._id),
  userId: d.userId ? String(d.userId) : null,
  userName: d.userName ?? '',
  userEmail: d.userEmail ?? '',
  action: d.action as AuditAction,
  category: d.category,
  description: d.description ?? '',
  resourceType: d.resourceType ?? '',
  resourceId: d.resourceId ?? '',
  ipAddress: d.ipAddress ?? '',
  userAgent: d.userAgent ?? '',
  device: deviceName(d.userAgent),
  status: d.status,
  severity: d.severity ?? 'info',
  // Cleaned again on the way out, in case an older record holds something it shouldn't.
  metadata: sanitizeMetadata(d.metadata ?? undefined),
  createdAt: d.createdAt,
});

/** Security events: the security category, and anything that failed or needs a look. */
const SECURITY_EVENTS = { $or: [{ category: 'security' }, { status: { $in: ['FAILED', 'WARNING'] } }] };

type Filter = Record<string, unknown>;

/** Every filter value has been through the validator: plain strings from fixed lists, or escaped. */
const filterFor = (f: Partial<AuditLogFilters>, { withStatus = true } = {}): Filter => {
  const and: Filter[] = [];
  if (f.search) {
    const re = new RegExp(escapeRegex(f.search), 'i');
    and.push({ $or: [{ userName: re }, { userEmail: re }] });
  }
  if (f.action) and.push({ action: f.action });
  if (f.category && f.category !== 'all') and.push({ category: f.category });
  if (withStatus && f.status && f.status !== 'all') and.push({ status: f.status });
  if (f.severity && f.severity !== 'all') and.push({ severity: f.severity });
  if (f.ip) and.push({ ipAddress: f.ip });
  const when = betweenDays(f.from, f.to);
  if (when) and.push({ createdAt: when });
  return and.length ? { $and: and } : {};
};

const page = async (filter: Filter, f: { page: number; limit: number; sortOrder?: 'asc' | 'desc' }) => {
  const order = f.sortOrder === 'asc' ? 1 : -1;
  const [docs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: order, _id: order }).skip(skipFor(f)).limit(f.limit).lean() as unknown as Promise<AuditDoc[]>,
    AuditLog.countDocuments(filter),
  ]);
  return { logs: docs.map(view), total, page: f.page, pages: Math.ceil(total / f.limit) };
};

/** The four cards: counted over the same filters as the list, whatever its status filter. */
export const auditStats = async (base: Filter = {}): Promise<AuditLogStats> => {
  const since = new Date(Date.now() - DAY_MS);
  const isAlert = { $and: [{ $eq: ['$category', 'security'] }, { $in: ['$status', ['FAILED', 'WARNING']] }] };
  const group = {
    $group: {
      _id: null,
      total: { $sum: 1 },
      successful: { $sum: { $cond: [{ $eq: ['$status', 'SUCCESS'] }, 1, 0] } },
      failed: { $sum: { $cond: [{ $eq: ['$status', 'FAILED'] }, 1, 0] } },
      securityAlerts: { $sum: { $cond: [isAlert, 1, 0] } },
    },
  };
  type Row = { total: number; successful: number; failed: number; securityAlerts: number };
  const [all, recent] = await Promise.all([
    AuditLog.aggregate<Row>([{ $match: base }, group]),
    AuditLog.aggregate<Row>([{ $match: { $and: [base, { createdAt: { $gte: since } }] } }, group]),
  ]);
  const a = all[0];
  const r = recent[0];
  return {
    total: a?.total ?? 0,
    successful: a?.successful ?? 0,
    failed: a?.failed ?? 0,
    securityAlerts: a?.securityAlerts ?? 0,
    last24h: { total: r?.total ?? 0, failed: r?.failed ?? 0, securityAlerts: r?.securityAlerts ?? 0 },
  };
};

/** GET /api/v1/audit-logs */
export const getAuditLogs = async (f: AuditLogFilters) => {
  const [list, stats] = await Promise.all([page(filterFor(f), f), auditStats(filterFor(f, { withStatus: false }))]);
  return { ...list, stats };
};

/** GET /api/v1/audit-logs/:id */
export const getAuditLogById = async (id: string) => {
  const doc = (await AuditLog.findById(id).lean()) as unknown as AuditDoc | null;
  return doc ? view(doc) : null;
};

/** GET /api/v1/audit-logs/security-events */
export const getSecurityEvents = async (f: AuditLogFilters) => {
  const filter = { $and: [SECURITY_EVENTS, filterFor(f)] };
  const [list, stats] = await Promise.all([page(filter, f), auditStats({ $and: [SECURITY_EVENTS, filterFor(f, { withStatus: false })] })]);
  return { ...list, stats };
};

/** GET /api/v1/audit-logs/user/:userId: everything about one account, for admins. */
export const getUserAuditLogs = async (userId: string, f: AuditLogFilters) => {
  const id = new mongoose.Types.ObjectId(userId);
  const [list, user] = await Promise.all([
    page({ $and: [{ userId: id }, filterFor(f)] }, f),
    User.findById(id).select('name email').lean() as unknown as Promise<{ _id: mongoose.Types.ObjectId; name: string; email: string } | null>,
  ]);
  return { ...list, user: user ? { id: String(user._id), name: user.name, email: user.email } : null };
};

/**
 * GET /api/v1/audit-logs/my-activity: the signed-in user's own records, and only theirs (the id is the access
 * token's). Without metadata or the raw user agent: what a person needs to spot something they didn't do.
 */
export const myActivity = async (userId: string, f: MyActivityFilters) => {
  const filter: Filter = {
    userId: new mongoose.Types.ObjectId(userId),
    // Other people's refused requests against this account are for admins.
    category: f.category === 'all' ? { $in: ['authentication', 'user', 'business', 'security'] } : f.category,
  };
  const [docs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor(f)).limit(f.limit).lean() as unknown as Promise<AuditDoc[]>,
    AuditLog.countDocuments(filter),
  ]);
  const activity: BeforeJson<MyActivityEntry>[] = docs.map((d) => ({
    id: String(d._id),
    action: d.action as AuditAction,
    category: d.category,
    description: d.description ?? '',
    status: d.status,
    ipAddress: d.ipAddress ?? '',
    device: deviceName(d.userAgent),
    createdAt: d.createdAt,
  }));
  return { activity, total, page: f.page, pages: Math.ceil(total / f.limit) };
};

// ---------- Redaction and retention (server only) ----------

/**
 * A deleted account's records stay (they are the history of what happened), but no longer name the
 * person. Straight on the collection: the model refuses every update (models/AuditLog.ts).
 */
export const redactAuditUser = async (userId: Id) => {
  await AuditLog.collection.updateMany(
    { userId: new mongoose.Types.ObjectId(String(userId)) },
    { $set: { userName: 'Deleted user', userEmail: '' } },
  );
};

/** Days to keep records; 0 (the default) keeps them forever. */
export const auditRetentionDays = () => intFromEnv('AUDIT_LOG_RETENTION_DAYS', 0, 0, 36_500);

/** Deletes records older than AUDIT_LOG_RETENTION_DAYS. Does nothing unless that is set. */
export const pruneAuditLogs = async (now = new Date()) => {
  const days = auditRetentionDays();
  if (!days) return 0;
  const result = await AuditLog.collection.deleteMany({ createdAt: { $lt: new Date(now.getTime() - days * DAY_MS) } });
  return result.deletedCount;
};
