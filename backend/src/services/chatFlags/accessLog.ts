import type { ChatFlagAuditAction, ChatFlagAuditEntry } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { chatFlagConfig } from '../../config/chatFlags.ts';
import FlaggedChatAuditLog from '../../models/FlaggedChatAuditLog.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { betweenDays, DAY_MS } from '../../utils/days.ts';
import { isSignedText, signText } from '../dataEncryption.ts';
import { maskText } from './sensitive.ts';

// The record of who did what with flagged chats (docs/FLAGGED_CHATS.md).
//
// recordAccess() is awaited before anything is shown or changed, and throws when the record can't be saved: no record, no
// access. Every record is numbered and signed together with the signature before it, with a key that is not in the
// database. So a record that was edited, removed or slipped in with database tools shows up in verifyAccessLog().

type Id = mongoose.Types.ObjectId;
type State = Record<string, string | number | null>;

/** Who is acting, as the server sees them (middleware/chatFlagMiddleware.ts). */
export interface AccessActor {
  id: string | null;
  name: string;
  /** "admin:security", "admin", "customer", "system" */
  role: string;
  ipAddress: string;
  userAgent: string;
  /** "GET /admin/flagged-chats/:id" */
  relatedAction: string;
}

export const SYSTEM_ACTOR: AccessActor = { id: null, name: 'System', role: 'system', ipAddress: '', userAgent: '', relatedAction: 'server' };

export interface AccessEvent {
  action: ChatFlagAuditAction;
  result?: 'granted' | 'denied' | 'failed';
  flag?: { _id: unknown; reference: string; conversation: unknown } | null;
  /** Typed by an admin or fixed text. Never text of a conversation. */
  reason?: string;
  previousState?: State;
  newState?: State;
}

export class AuditUnavailableError extends Error {
  constructor() {
    super('The access log can’t be written right now, so this was not done. Please try again.');
    this.name = 'AuditUnavailableError';
  }
}

interface Row {
  _id: Id;
  seq: number;
  admin: Id | null;
  adminName: string;
  adminRole: string;
  flag: Id | null;
  flagReference: string;
  conversation: Id | null;
  action: ChatFlagAuditAction;
  result: 'granted' | 'denied' | 'failed';
  reason: string;
  relatedAction: string;
  previousState: string;
  newState: string;
  ipAddress: string;
  userAgent: string;
  createdAt: Date;
  previousSignature: string;
  keyId: string;
  signature: string;
}

/** What is signed: every field, in a fixed order. */
const signedText = (r: Omit<Row, '_id' | 'keyId' | 'signature'>) =>
  JSON.stringify([
    r.seq,
    r.admin ? String(r.admin) : null,
    r.adminName,
    r.adminRole,
    r.flag ? String(r.flag) : null,
    r.flagReference,
    r.conversation ? String(r.conversation) : null,
    r.action,
    r.result,
    r.reason,
    r.relatedAction,
    r.previousState,
    r.newState,
    r.ipAddress,
    r.userAgent,
    r.createdAt.toISOString(),
    r.previousSignature,
  ]);

const objectId = (v: unknown) => (v ? new mongoose.Types.ObjectId(String(v)) : null);
const isTaken = (err: unknown) => (err as { code?: number }).code === 11000;

const MAX_TRIES = 12;

const append = async (actor: AccessActor, event: AccessEvent) => {
  for (let attempt = 1; ; attempt++) {
    const last = await FlaggedChatAuditLog.findOne().sort({ seq: -1 }).select('seq signature').lean<Pick<Row, 'seq' | 'signature'>>();
    const record = {
      seq: (last?.seq ?? 0) + 1,
      admin: objectId(actor.id),
      adminName: actor.name.slice(0, 120),
      adminRole: actor.role.slice(0, 40),
      flag: objectId(event.flag?._id),
      flagReference: event.flag?.reference ?? '',
      conversation: objectId(event.flag?.conversation),
      action: event.action,
      result: event.result ?? ('granted' as const),
      reason: maskText(event.reason ?? '').text.slice(0, 300),
      relatedAction: actor.relatedAction.slice(0, 160),
      previousState: JSON.stringify(event.previousState ?? {}),
      newState: JSON.stringify(event.newState ?? {}),
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      createdAt: new Date(),
      previousSignature: last?.signature ?? '',
    };
    try {
      await FlaggedChatAuditLog.create({ ...record, ...signText(signedText(record)) });
      return;
    } catch (err) {
      // Another server took this number: try the next one.
      if (!isTaken(err) || attempt >= MAX_TRIES) throw err;
      await new Promise((r) => setTimeout(r, Math.random() * 20 * attempt));
    }
  }
};

/** One after the other within this server. */
let queue: Promise<unknown> = Promise.resolve();

/** Throws AuditUnavailableError when it could not be saved: then nothing may be shown or changed. */
export const recordAccess = async (actor: AccessActor, event: AccessEvent) => {
  const mine = queue.then(() => append(actor, event));
  queue = mine.catch(() => undefined);
  try {
    await mine;
  } catch (err) {
    console.error(`[flagged-chats] ${event.action} not recorded:`, (err as Error).message);
    throw new AuditUnavailableError();
  }
};

/** For something that is refused or didn't happen anyway. Never throws. */
export const recordRefusal = async (actor: AccessActor, event: AccessEvent) => {
  try {
    await recordAccess(actor, event);
  } catch {
    // Already logged. The answer is a refusal either way.
  }
};

// ---------- Reading ----------

const stateOf = (json: string): State => {
  try {
    return JSON.parse(json) as State;
  } catch {
    return {};
  }
};

const entryJson = (r: Row): BeforeJson<ChatFlagAuditEntry> => ({
  id: String(r._id),
  seq: r.seq,
  adminId: r.admin ? String(r.admin) : null,
  adminName: r.adminName,
  adminRole: r.adminRole,
  flagId: r.flag ? String(r.flag) : null,
  flagReference: r.flagReference,
  conversationId: r.conversation ? String(r.conversation) : null,
  action: r.action,
  result: r.result,
  reason: r.reason,
  relatedAction: r.relatedAction,
  previousState: stateOf(r.previousState),
  newState: stateOf(r.newState),
  ipAddress: r.ipAddress,
  userAgent: r.userAgent,
  createdAt: r.createdAt,
});

export interface AccessLogFilters {
  flagId?: string;
  action?: ChatFlagAuditAction | 'all';
  result?: 'granted' | 'denied' | 'failed' | 'all';
  adminId?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

export const listAccessLog = async (q: AccessLogFilters) => {
  const days = betweenDays(q.from, q.to);
  const filter = {
    ...(q.flagId && { flag: objectId(q.flagId) }),
    ...(q.action && q.action !== 'all' && { action: q.action }),
    ...(q.result && q.result !== 'all' && { result: q.result }),
    ...(q.adminId && { admin: objectId(q.adminId) }),
    ...(days && { createdAt: days }),
  };
  const [rows, total] = await Promise.all([
    FlaggedChatAuditLog.find(filter).sort({ seq: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<Row[]>(),
    FlaggedChatAuditLog.countDocuments(filter),
  ]);
  return { entries: rows.map(entryJson), total, page: q.page, pages: Math.ceil(total / q.limit) };
};

// ---------- Checking ----------

/** Goes through every record: numbered without gaps, each one following the one before, signatures intact. */
export const verifyAccessLog = async () => {
  let checked = 0;
  let previous: Row | null = null;
  const broken = (problem: string) => ({ intact: false, checked, problem });
  for await (const doc of FlaggedChatAuditLog.find().sort({ seq: 1 }).lean<Row[]>().cursor()) {
    const row = doc as unknown as Row;
    if (!previous && row.seq > 1 && !chatFlagConfig().auditRetentionDays) return broken(`The log starts at record ${row.seq}: the records before it are missing.`);
    if (previous && row.seq !== previous.seq + 1) return broken(`Records are missing between ${previous.seq} and ${row.seq}.`);
    if (previous && row.previousSignature !== previous.signature) return broken(`Record ${row.seq} doesn’t follow record ${previous.seq}: one of them was replaced.`);
    const signed = isSignedText(signedText(row), row.keyId, row.signature);
    if (signed === null) return broken(`Record ${row.seq} was signed with an encryption key that isn’t configured any more, so it can’t be checked.`);
    if (!signed) return broken(`Record ${row.seq} was changed after it was written.`);
    previous = row;
    checked++;
  }
  return { intact: true, checked, problem: '' };
};

/** Records past CHAT_FLAG_AUDIT_RETENTION_DAYS. Without it nothing is ever removed. */
export const pruneAccessLog = async (now = new Date()) => {
  const { auditRetentionDays } = chatFlagConfig();
  if (!auditRetentionDays) return 0;
  // Around the append-only model, on purpose: this is the only place that removes records.
  const { deletedCount } = await FlaggedChatAuditLog.collection.deleteMany({ createdAt: { $lt: new Date(now.getTime() - auditRetentionDays * DAY_MS) } });
  return deletedCount;
};
