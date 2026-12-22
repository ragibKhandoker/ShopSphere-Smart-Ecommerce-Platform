// The shared state of database maintenance (docs/DATABASE_MAINTENANCE.md): the lock that lets one heavy operation run
// at a time (on any server), maintenance mode during a restore, the clean-up settings, and the history of runs.

import { randomBytes } from 'node:crypto';
import os from 'node:os';
import type {
  CleanupReport,
  CleanupTaskId,
  CleanupTaskSettings,
  MaintenanceRun as MaintenanceRunDto,
  MaintenanceRunKind,
  MaintenanceRunStatus,
  MaintenanceTrigger,
  RetentionReport,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { CLEANUP_TASKS, maintenanceConfig, taskDefinition } from '../../config/databaseMaintenance.ts';
import MaintenanceRun from '../../models/MaintenanceRun.ts';
import MaintenanceState from '../../models/MaintenanceState.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';

/** This server process, as the lock's owner. */
export const SERVER_ID = `${os.hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;

// ---------- The lock: one heavy operation at a time ----------

export interface LockInfo {
  runId: string;
  kind: MaintenanceRunKind;
  name: string;
  startedAt: Date;
}

/** Takes the lock for a run. False when another live run holds it. Atomic: two servers can't both get it. */
export const acquireLock = async (runId: string, kind: MaintenanceRunKind, name: string): Promise<boolean> => {
  const now = new Date();
  try {
    const doc = await MaintenanceState.findOneAndUpdate(
      { _id: 'lock', $or: [{ runId: null }, { expiresAt: { $lte: now } }] },
      { $set: { owner: SERVER_ID, runId, kind, name, expiresAt: new Date(now.getTime() + maintenanceConfig().lockMs) } },
      { upsert: true, new: true },
    ).lean();
    return doc?.runId === runId;
  } catch (err) {
    // The lock exists and is held: the upsert tried to insert a second "lock".
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
};

export const releaseLock = async (runId: string) => {
  await MaintenanceState.updateOne({ _id: 'lock', runId }, { $set: { runId: null, kind: null, name: null, owner: null, expiresAt: null } });
};

/** Keeps the lock (and the run) alive while working. */
export const heartbeat = async (runId: string) => {
  const now = new Date();
  await Promise.all([
    MaintenanceState.updateOne({ _id: 'lock', runId }, { $set: { expiresAt: new Date(now.getTime() + maintenanceConfig().lockMs) } }),
    MaintenanceRun.updateOne({ _id: runId }, { $set: { heartbeatAt: now } }),
  ]);
};

/** The live lock, if any. */
export const currentLock = async (): Promise<LockInfo | null> => {
  const doc = await MaintenanceState.findOne({ _id: 'lock', runId: { $ne: null }, expiresAt: { $gt: new Date() } }).lean();
  if (!doc?.runId) return null;
  return { runId: doc.runId, kind: doc.kind as MaintenanceRunKind, name: doc.name ?? '', startedAt: doc.updatedAt as Date };
};

/**
 * Runs `work` holding the lock, with a heartbeat every 30 seconds. The lock is always let go, also on errors.
 * Returns false (and does nothing) when the lock is taken.
 */
export const withLock = async <T>(runId: string, kind: MaintenanceRunKind, name: string, work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
  if (!(await acquireLock(runId, kind, name))) return { ok: false };
  const timer = setInterval(() => void heartbeat(runId).catch(() => {}), 30_000);
  timer.unref?.();
  try {
    return { ok: true, value: await work() };
  } finally {
    clearInterval(timer);
    await releaseLock(runId).catch((err) => console.error('[maintenance] Couldn’t release the lock:', (err as Error).message));
  }
};

/**
 * Takes the lock now (so the caller can answer "busy" straight away), then does `work` in the background with
 * heartbeats, letting the lock go when it ends. False when the lock is taken. `work` must handle its own errors;
 * anything it throws anyway is logged.
 */
export const startLockedJob = async (runId: string, kind: MaintenanceRunKind, name: string, work: () => Promise<void>): Promise<boolean> => {
  if (!(await acquireLock(runId, kind, name))) return false;
  const timer = setInterval(() => void heartbeat(runId).catch(() => {}), 30_000);
  timer.unref?.();
  void (async () => {
    try {
      await work();
    } catch (err) {
      console.error(`[maintenance] ${name} failed:`, safeError(err));
    } finally {
      clearInterval(timer);
      await releaseLock(runId).catch(() => {});
    }
  })();
  return true;
};

// ---------- Maintenance mode ----------

let modeHere = false;
let modeCache: { on: boolean; at: number } = { on: false, at: 0 };

export const setMaintenanceMode = async (on: boolean, reason: string | null = null) => {
  modeHere = on;
  modeCache = { on, at: Date.now() };
  await MaintenanceState.updateOne({ _id: 'mode' }, { $set: { on, reason, owner: on ? SERVER_ID : null } }, { upsert: true });
};

/** On while a restore runs, on this server or another. Read from the database at most every 3 seconds. */
export const isMaintenanceMode = async (): Promise<boolean> => {
  if (modeHere) return true;
  if (Date.now() - modeCache.at < 3000) return modeCache.on;
  try {
    const doc = await MaintenanceState.findById('mode').select('on').lean();
    modeCache = { on: Boolean(doc?.on), at: Date.now() };
  } catch {
    modeCache = { on: false, at: Date.now() };
  }
  return modeCache.on;
};

// ---------- Clean-up settings ----------

export type CleanupSettings = Record<CleanupTaskId, CleanupTaskSettings>;

export const cleanupSettings = async (): Promise<CleanupSettings> => {
  const doc = await MaintenanceState.findById('settings').lean();
  const saved = (doc?.tasks ?? {}) as Partial<Record<CleanupTaskId, Partial<CleanupTaskSettings>>>;
  return Object.fromEntries(
    CLEANUP_TASKS.map((t) => {
      const s = { ...t.defaults, ...(saved[t.id] ?? {}) };
      // A saved retention outside today's limits (they may have changed) falls back to the default.
      const r = t.retention;
      const retentionDays = r ? (typeof s.retentionDays === 'number' && s.retentionDays >= r.min && s.retentionDays <= r.max ? s.retentionDays : r.default) : null;
      return [t.id, { enabled: Boolean(s.enabled), autoRun: Boolean(s.autoRun) && !t.reportOnly, retentionDays }];
    }),
  ) as CleanupSettings;
};

export const saveCleanupSettings = async (changes: Partial<Record<CleanupTaskId, Partial<CleanupTaskSettings>>>, userId: string | null) => {
  const current = await cleanupSettings();
  const next = { ...current };
  for (const [id, change] of Object.entries(changes) as [CleanupTaskId, Partial<CleanupTaskSettings>][]) {
    const def = taskDefinition(id);
    next[id] = {
      enabled: change.enabled ?? current[id].enabled,
      autoRun: def.reportOnly ? false : (change.autoRun ?? current[id].autoRun),
      retentionDays: def.retention ? (change.retentionDays ?? current[id].retentionDays) : null,
    };
  }
  await MaintenanceState.updateOne({ _id: 'settings' }, { $set: { tasks: next, ...(userId && { updatedBy: userId }) } }, { upsert: true });
  return { before: current, after: next };
};

/** Claims a task's automatic run for this period (atomic): false when another server already did. */
export const claimAutoRun = async (taskId: CleanupTaskId, dueBefore: Date) => {
  const field = `autoRuns.${taskId}`;
  const res = await MaintenanceState.updateOne(
    { _id: 'settings', $or: [{ [field]: { $exists: false } }, { [field]: { $lt: dueBefore } }] },
    { $set: { [field]: new Date() } },
  );
  if (res.matchedCount === 0) {
    // No settings document yet: create it, claiming the run.
    try {
      await MaintenanceState.create({ _id: 'settings', autoRuns: { [taskId]: new Date() } });
      return true;
    } catch {
      return false;
    }
  }
  return res.modifiedCount === 1;
};

// ---------- Runs: the history ----------

export interface StartRun {
  kind: MaintenanceRunKind;
  name: string;
  trigger: MaintenanceTrigger;
  userId?: string | null;
  taskId?: CleanupTaskId | null;
  backupId?: string | null;
}

export const startRun = async ({ kind, name, trigger, userId = null, taskId = null, backupId = null }: StartRun) => {
  const run = await MaintenanceRun.create({ kind, name, trigger, taskId, backupId, initiatedBy: userId, status: 'running', startedAt: new Date() });
  return String(run._id);
};

export const setRunProgress = async (runId: string, progress: { done: number; total: number; step: string }) => {
  await MaintenanceRun.updateOne({ _id: runId }, { $set: { progress, heartbeatAt: new Date() } }).catch(() => {});
};

export interface FinishRun {
  status: Exclude<MaintenanceRunStatus, 'running'>;
  summary: string;
  report?: CleanupReport | null;
  retention?: RetentionReport | null;
  errorSummary?: string | null;
  backupId?: string | null;
}

export const finishRun = async (runId: string, { status, summary, report, retention, errorSummary = null, backupId }: FinishRun) => {
  const run = await MaintenanceRun.findById(runId).select('startedAt').lean();
  const completedAt = new Date();
  await MaintenanceRun.updateOne(
    { _id: runId },
    {
      $set: {
        status,
        summary: summary.slice(0, 300),
        completedAt,
        durationMs: run ? completedAt.getTime() - new Date(run.startedAt as Date).getTime() : null,
        errorSummary: errorSummary ? safeError(errorSummary).slice(0, 1000) : null,
        progress: null,
        ...(report !== undefined && { report }),
        ...(retention !== undefined && { retention }),
        ...(backupId !== undefined && { backupId }),
      },
    },
  );
};

/** A one-moment event (a download, a deletion, a setting changed): a finished run straight away. */
export const recordEvent = async (event: StartRun & { summary: string; status?: 'completed' | 'failed'; errorSummary?: string }) => {
  const now = new Date();
  await MaintenanceRun.create({
    kind: event.kind,
    name: event.name,
    trigger: event.trigger,
    taskId: event.taskId ?? null,
    backupId: event.backupId ?? null,
    initiatedBy: event.userId ?? null,
    status: event.status ?? 'completed',
    startedAt: now,
    completedAt: now,
    durationMs: 0,
    summary: event.summary.slice(0, 300),
    errorSummary: event.errorSummary ? safeError(event.errorSummary) : null,
  });
};

/**
 * An error as it may be stored and shown: no connection strings, credentials, keys, tokens or file paths.
 */
export const safeError = (err: unknown): string => {
  const text = err instanceof Error ? err.message : String(err);
  return text
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://[hidden]')
    .replace(/https?:\/\/[^\s'"]*@[^\s'"]+/gi, '[url hidden]')
    .replace(/(api[_-]?key|secret|password|token|signature)=([^&\s]+)/gi, '$1=[hidden]')
    .replace(/[A-Za-z]:\\[^\s'"]+|\/(?:home|var|usr|opt|tmp|srv|app|mnt|data)\/[^\s'"]+/g, '[path]')
    .slice(0, 500);
};

type Id = mongoose.Types.ObjectId | string;
type RunDoc = {
  _id: Id;
  kind: MaintenanceRunKind;
  name: string;
  taskId: CleanupTaskId | null;
  backupId: string | null;
  trigger: MaintenanceTrigger;
  initiatedBy: { _id: Id; name?: string } | null;
  status: MaintenanceRunStatus;
  startedAt: Date;
  completedAt: Date | null;
  durationMs: number | null;
  summary: string;
  progress: { done: number; total: number; step: string } | null;
  errorSummary: string | null;
  report: CleanupReport | null;
  retention: RetentionReport | null;
};

export const toRun = (doc: RunDoc): BeforeJson<MaintenanceRunDto> => ({
  id: String(doc._id),
  kind: doc.kind,
  name: doc.name,
  taskId: doc.taskId ?? null,
  backupId: doc.backupId ?? null,
  trigger: doc.trigger,
  initiatedBy: doc.initiatedBy ? { id: String(doc.initiatedBy._id), name: doc.initiatedBy.name || 'Admin' } : null,
  status: doc.status,
  startedAt: doc.startedAt,
  completedAt: doc.completedAt ?? null,
  durationMs: doc.durationMs ?? null,
  summary: doc.summary ?? '',
  progress: doc.progress?.total ? { done: doc.progress.done, total: doc.progress.total, step: doc.progress.step } : null,
  errorSummary: doc.errorSummary ?? null,
  report: (doc.report as CleanupReport | null) ?? null,
  retention: (doc.retention as RetentionReport | null) ?? null,
});

export const getRun = async (id: string) => {
  const doc = await MaintenanceRun.findById(id).populate('initiatedBy', 'name').lean();
  return doc ? toRun(doc as unknown as RunDoc) : null;
};

export const listRuns = async ({ kind, taskId, status, page, limit }: { kind: MaintenanceRunKind | 'all'; taskId?: CleanupTaskId; status: MaintenanceRunStatus | 'all'; page: number; limit: number }) => {
  const match = { ...(kind !== 'all' && { kind }), ...(taskId && { taskId }), ...(status !== 'all' && { status }) };
  const [docs, total] = await Promise.all([
    MaintenanceRun.find(match).sort({ startedAt: -1 }).skip((page - 1) * limit).limit(limit).populate('initiatedBy', 'name').lean(),
    MaintenanceRun.countDocuments(match),
  ]);
  return { runs: (docs as unknown as RunDoc[]).map(toRun), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/**
 * At start: runs whose server stopped (no heartbeat for the lock time) are marked failed, so the history never
 * shows something "running" forever. Returns how many.
 */
export const failStaleRuns = async () => {
  const before = new Date(Date.now() - maintenanceConfig().lockMs);
  const res = await MaintenanceRun.updateMany(
    { status: 'running', heartbeatAt: { $lt: before } },
    { $set: { status: 'failed', completedAt: new Date(), errorSummary: 'Interrupted: the server stopped before it finished', progress: null } },
  );
  return res.modifiedCount;
};
