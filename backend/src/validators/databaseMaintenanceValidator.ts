import * as z from 'zod';
import type { CleanupTaskId } from '@shopsphere/shared';
import { CLEANUP_TASK_IDS, taskDefinition } from '../config/databaseMaintenance.ts';
import { BACKUP_DESTINATIONS, BACKUP_ID_RE, BACKUP_STATUSES, BACKUP_TRIGGERS, BACKUP_TYPES } from '../models/DatabaseBackup.ts';
import { BACKUP_FREQUENCIES } from '../models/BackupSchedule.ts';
import { RUN_KINDS, RUN_STATUSES } from '../models/MaintenanceRun.ts';
import { isTimeZone } from '../services/maintenance/scheduleTime.ts';
import { choice, dayInUrl, idInUrl, lineOfText, objectId, optionalInUrl, paging, refuseWith, requiredLine } from './commonValidator.ts';

// Database maintenance (docs/DATABASE_MAINTENANCE.md): /api/v1/admin/database. Every value is checked against an allowlist:
// backups are named by their id only (bk_YYYYMMDD_HHMMSS_xxxxxx), tasks by their known ids, collections by name.

const backupId = {
  params: z.object({
    id: z.string('Backup not found').refine((v) => BACKUP_ID_RE.test(v), { error: 'Backup not found', ...refuseWith('BACKUP_NOT_FOUND', 404) }),
  }),
};
const runId = { params: z.object({ id: idInUrl('Run not found', 'RUN_NOT_FOUND', 404) }) };
const scheduleId = { params: z.object({ id: idInUrl('Schedule not found', 'SCHEDULE_NOT_FOUND', 404) }) };

const taskId = z.enum(CLEANUP_TASK_IDS, 'Choose a known clean-up task');
const confirm = z.literal(true, { error: 'Confirm the action with { confirm: true }' });
/** A collection name as MongoDB allows it, without anything that could reach another database or a system collection. */
const collectionName = z
  .string('Each collection must be a name')
  .regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,119}$/, 'Not a valid collection name')
  .refine((v) => !v.startsWith('system.') && !v.startsWith('__restore_'), 'This collection can’t be backed up');
const collections = z.array(collectionName, 'collections must be a list').max(200, 'At most 200 collections');

// ---------- Clean-up ----------

export const previewCleanupRequest = { body: z.object({ taskId }) };

export const executeCleanupRequest = {
  body: z.object({ taskId, previewRunId: objectId('previewRunId must be the id of a preview run'), confirm }),
};

const taskSettings = z.strictObject({
  enabled: z.boolean('enabled must be true or false').optional(),
  autoRun: z.boolean('autoRun must be true or false').optional(),
  retentionDays: z.number('retentionDays must be a number of days').int('retentionDays must be a whole number').optional(),
});

export const updateCleanupSettingsRequest = {
  body: z.object({
    tasks: z
      .partialRecord(taskId, taskSettings, 'tasks must name clean-up tasks')
      .superRefine((tasks, ctx) => {
        for (const [id, s] of Object.entries(tasks) as [CleanupTaskId, z.infer<typeof taskSettings>][]) {
          const def = taskDefinition(id);
          if (s.retentionDays === undefined) continue;
          if (!def.retention) ctx.addIssue({ code: 'custom', path: [id, 'retentionDays'], message: `${def.name} has no retention period` });
          else if (s.retentionDays < def.retention.min || s.retentionDays > def.retention.max) {
            // Too short a period would remove data people still expect to see: refused, never silently raised.
            ctx.addIssue({ code: 'custom', path: [id, 'retentionDays'], message: `${def.name}: keep ${def.retention.min}–${def.retention.max} days` });
          }
          if (s.autoRun && def.reportOnly) ctx.addIssue({ code: 'custom', path: [id, 'autoRun'], message: `${def.name} only reports and can’t run by itself` });
        }
      }),
  }),
};

export const listRunsRequest = {
  query: z.object({
    kind: choice('kind', ['all', ...RUN_KINDS] as const, 'all'),
    taskId: optionalInUrl(taskId.optional()),
    status: choice('status', ['all', ...RUN_STATUSES] as const, 'all'),
    ...paging(20),
  }),
};

export const runRequest = runId;

// ---------- Backups ----------

export const listBackupsRequest = {
  query: z.object({
    status: choice('status', ['all', ...BACKUP_STATUSES] as const, 'all'),
    type: choice('type', ['all', ...BACKUP_TYPES] as const, 'all'),
    trigger: choice('trigger', ['all', ...BACKUP_TRIGGERS] as const, 'all'),
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    sort: choice('sort', ['createdAt', 'sizeBytes', 'name'] as const, 'createdAt'),
    sortOrder: choice('sortOrder', ['desc', 'asc'] as const, 'desc'),
    ...paging(10),
  }),
};

export const createBackupRequest = {
  body: z
    .object({
      type: z.enum(BACKUP_TYPES, 'type must be full or selective'),
      collections: collections.optional(),
      name: lineOfText('Name', { max: 120 }).optional(),
      destination: z.enum(BACKUP_DESTINATIONS, 'destination must be local or cloudinary').optional(),
    })
    .superRefine((b, ctx) => {
      if (b.type === 'selective' && !b.collections?.length) ctx.addIssue({ code: 'custom', path: ['collections'], message: 'Choose one or more collections' });
    }),
};

export const backupRequest = backupId;

export const updateBackupRequest = {
  ...backupId,
  body: z
    .object({
      protected: z.boolean('protected must be true or false').optional(),
      name: requiredLine('Name', { min: 2, max: 120 }).optional(),
    })
    .refine((b) => b.protected !== undefined || b.name !== undefined, 'Send protected or name'),
};

export const restoreBackupRequest = {
  ...backupId,
  body: z.object({
    confirm,
    confirmText: z.string('Type the backup id to confirm').trim().max(64, 'Type the backup id to confirm'),
    password: z.string('password must be text').max(200).optional(),
    preRestoreBackup: z.boolean('preRestoreBackup must be true or false').default(true),
  }),
};

// ---------- Schedules ----------

const scheduleBody = z
  .object({
    name: requiredLine('Name', { min: 2, max: 80 }),
    enabled: z.boolean('enabled must be true or false'),
    frequency: z.enum(BACKUP_FREQUENCIES, 'frequency must be daily, weekly or monthly'),
    time: z.string('time must be HH:MM').regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM, 24 hours'),
    timezone: z.string('timezone must be a time zone').max(64).refine(isTimeZone, 'Not a known time zone (like Asia/Dhaka)'),
    dayOfWeek: z.number('dayOfWeek must be 0 (Sunday) to 6').int().min(0).max(6).nullable().optional(),
    dayOfMonth: z.number('dayOfMonth must be 1 to 28').int().min(1, 'dayOfMonth must be 1 to 28').max(28, 'dayOfMonth must be 1 to 28 (every month has those)').nullable().optional(),
    type: z.enum(BACKUP_TYPES, 'type must be full or selective'),
    collections: collections.optional(),
    destination: z.enum(BACKUP_DESTINATIONS, 'destination must be local or cloudinary'),
    keepLast: z.number('keepLast must be a number').int('keepLast must be a whole number').min(1, 'Keep at least 1 backup').max(365, 'Keep at most 365 backups'),
  })
  .superRefine((b, ctx) => {
    if (b.frequency === 'weekly' && (b.dayOfWeek === undefined || b.dayOfWeek === null)) ctx.addIssue({ code: 'custom', path: ['dayOfWeek'], message: 'Choose the day of the week' });
    if (b.frequency === 'monthly' && (b.dayOfMonth === undefined || b.dayOfMonth === null)) ctx.addIssue({ code: 'custom', path: ['dayOfMonth'], message: 'Choose the day of the month' });
    if (b.type === 'selective' && !b.collections?.length) ctx.addIssue({ code: 'custom', path: ['collections'], message: 'Choose one or more collections' });
  });

export const createScheduleRequest = { body: scheduleBody };

/** POST /retention/apply: removes backups, so it has to be confirmed. */
export const applyRetentionRequest = { body: z.object({ confirm }) };
export const updateScheduleRequest = { ...scheduleId, body: scheduleBody };
export const scheduleRequest = scheduleId;
