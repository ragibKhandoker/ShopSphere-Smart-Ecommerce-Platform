// Backup schedules (docs/DATABASE_MAINTENANCE.md, "Schedules"): saving them, and running the due ones. The run time is
// stored (nextRunAt), so restarts and deploys neither skip nor repeat a run; a due schedule is claimed with one atomic
// update, so with several servers each run happens once. A run that finds another maintenance job busy waits for the
// next check (every minute) instead of overlapping it.

import type { BackupSchedule, MaintenanceTrigger, SaveBackupScheduleRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { maintenanceConfig } from '../../config/databaseMaintenance.ts';
import BackupScheduleModel from '../../models/BackupSchedule.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { notifyAdmins, startBackup } from './backups.ts';
import { nextRunAfter, timeZones } from './scheduleTime.ts';
import { currentLock, recordEvent } from './state.ts';

type Id = mongoose.Types.ObjectId | string;
type ScheduleDoc = {
  _id: Id;
  name: string;
  enabled: boolean;
  frequency: BackupSchedule['frequency'];
  time: string;
  timezone: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  type: BackupSchedule['type'];
  collections: string[];
  destination: BackupSchedule['destination'];
  keepLast: number;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  lastStatus: 'completed' | 'failed' | null;
  lastError: string | null;
  retries: number;
  createdAt: Date;
};

export const DEFAULT_KEEP = { daily: 7, weekly: 4, monthly: 6 } as const;

export const toSchedule = (s: ScheduleDoc): BeforeJson<BackupSchedule> => ({
  id: String(s._id),
  name: s.name,
  enabled: s.enabled,
  frequency: s.frequency,
  time: s.time,
  timezone: s.timezone,
  dayOfWeek: s.frequency === 'weekly' ? (s.dayOfWeek ?? 0) : null,
  dayOfMonth: s.frequency === 'monthly' ? (s.dayOfMonth ?? 1) : null,
  type: s.type,
  collections: s.collections ?? [],
  destination: s.destination,
  keepLast: s.keepLast,
  nextRunAt: s.enabled ? (s.nextRunAt ?? null) : null,
  lastRunAt: s.lastRunAt ?? null,
  lastStatus: s.lastStatus ?? null,
  lastError: s.lastError ?? null,
  createdAt: s.createdAt,
});

export const listSchedules = async () => ({
  schedules: ((await BackupScheduleModel.find().sort({ createdAt: 1 }).lean()) as unknown as ScheduleDoc[]).map(toSchedule),
  timezones: timeZones(),
});

const fields = (body: SaveBackupScheduleRequest) => ({
  name: body.name,
  enabled: body.enabled,
  frequency: body.frequency,
  time: body.time,
  timezone: body.timezone,
  dayOfWeek: body.frequency === 'weekly' ? (body.dayOfWeek ?? 0) : null,
  dayOfMonth: body.frequency === 'monthly' ? (body.dayOfMonth ?? 1) : null,
  type: body.type,
  collections: body.type === 'selective' ? (body.collections ?? []) : [],
  destination: body.destination,
  keepLast: body.keepLast,
});

export type ScheduleProblem = 'not_found' | 'storage_unavailable';

export const createSchedule = async (body: SaveBackupScheduleRequest, userId: string): Promise<{ ok: true; schedule: BeforeJson<BackupSchedule> } | { ok: false; problem: ScheduleProblem }> => {
  if (!maintenanceConfig().destinations.includes(body.destination)) return { ok: false, problem: 'storage_unavailable' };
  const f = fields(body);
  const doc = await BackupScheduleModel.create({ ...f, nextRunAt: f.enabled ? nextRunAfter(f) : null, createdBy: userId });
  await recordEvent({ kind: 'schedule', name: `Schedule “${f.name}” created`, trigger: 'manual', userId, summary: `${f.frequency} at ${f.time} ${f.timezone}, keeps ${f.keepLast}` });
  return { ok: true, schedule: toSchedule(doc.toObject() as unknown as ScheduleDoc) };
};

export const updateSchedule = async (id: string, body: SaveBackupScheduleRequest, userId: string): Promise<{ ok: true; schedule: BeforeJson<BackupSchedule> } | { ok: false; problem: ScheduleProblem }> => {
  if (!maintenanceConfig().destinations.includes(body.destination)) return { ok: false, problem: 'storage_unavailable' };
  const f = fields(body);
  const doc = await BackupScheduleModel.findByIdAndUpdate(id, { $set: { ...f, nextRunAt: f.enabled ? nextRunAfter(f) : null, retries: 0 } }, { new: true }).lean();
  if (!doc) return { ok: false, problem: 'not_found' };
  await recordEvent({ kind: 'schedule', name: `Schedule “${f.name}” changed`, trigger: 'manual', userId, summary: f.enabled ? `${f.frequency} at ${f.time} ${f.timezone}, keeps ${f.keepLast}` : 'Switched off' });
  return { ok: true, schedule: toSchedule(doc as unknown as ScheduleDoc) };
};

export const deleteSchedule = async (id: string, userId: string) => {
  const doc = await BackupScheduleModel.findByIdAndDelete(id).lean();
  if (!doc) return null;
  // Its backups stay; retention then keeps the latest 7 of them (docs: "a deleted schedule").
  await recordEvent({ kind: 'schedule', name: `Schedule “${doc.name}” deleted`, trigger: 'manual', userId, summary: 'Its backups are kept' });
  return { name: doc.name };
};

/**
 * Called when a scheduled backup ends: the status, and a retry for a failure (at most BACKUP_RETRY_LIMIT, every
 * BACKUP_RETRY_MINUTES), never later than the next regular run.
 */
export const afterScheduledBackup = async (scheduleId: string, ok: boolean, error: string | null) => {
  const cfg = maintenanceConfig();
  const s = (await BackupScheduleModel.findById(scheduleId).lean()) as unknown as ScheduleDoc | null;
  if (!s) return;
  const regular = s.enabled ? nextRunAfter(s) : null;
  if (ok) {
    await BackupScheduleModel.updateOne({ _id: scheduleId }, { $set: { lastStatus: 'completed', lastError: null, retries: 0, nextRunAt: regular } });
    return;
  }
  const retry = s.retries < cfg.retryLimit ? new Date(Date.now() + cfg.retryMinutes * 60_000) : null;
  const next = retry && (!regular || retry < regular) ? retry : regular;
  await BackupScheduleModel.updateOne(
    { _id: scheduleId },
    { $set: { lastStatus: 'failed', lastError: error?.slice(0, 500) ?? 'Failed', nextRunAt: next, retries: next === retry ? s.retries + 1 : 0 } },
  );
  if (!retry || next !== retry) {
    await notifyAdmins(`maintenance:schedule-failed:${scheduleId}:${Date.now()}`, 'Scheduled backup failed', `The schedule “${s.name}” couldn’t make its backup${s.retries ? ` after ${s.retries + 1} tries` : ''}: ${(error ?? 'unknown error').slice(0, 160)}`);
  }
};

/** Scheduler: starts the most overdue schedule, if nothing else runs. */
export const runDueSchedules = async (trigger: MaintenanceTrigger = 'scheduled') => {
  if (await currentLock()) return;
  const now = new Date();
  const due = (await BackupScheduleModel.findOne({ enabled: true, nextRunAt: { $lte: now }, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] })
    .sort({ nextRunAt: 1 })
    .lean()) as unknown as (ScheduleDoc & { lockedUntil: Date | null }) | null;
  if (!due) return;
  // The claim: only one server gets it.
  const claimed = await BackupScheduleModel.updateOne(
    { _id: due._id, nextRunAt: due.nextRunAt, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + 5 * 60_000), lastRunAt: now } },
  );
  if (claimed.modifiedCount !== 1) return;
  const result = await startBackup({ type: due.type, collections: due.collections, destination: due.destination, trigger: trigger === 'scheduled' ? 'scheduled' : 'cli', scheduleId: String(due._id), name: `${due.name} ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC` });
  if (!result.ok) {
    if (result.problem === 'busy' || result.problem === 'maintenance_mode') {
      // Another job started meanwhile: try again at the next check, without counting it as a failure.
      await BackupScheduleModel.updateOne({ _id: due._id }, { $set: { lockedUntil: null } });
      return;
    }
    await afterScheduledBackup(String(due._id), false, `${result.problem}${result.detail ? `: ${result.detail}` : ''}`);
  }
  // The outcome of a started backup is recorded when it ends (backups.ts calls afterScheduledBackup).
  await BackupScheduleModel.updateOne({ _id: due._id }, { $set: { lockedUntil: null, ...(result.ok && { nextRunAt: nextRunAfter(due) }) } });
};
