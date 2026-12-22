import fs from 'node:fs';
import type {
  ApiMessage,
  BackupListResponse,
  BackupResponse,
  BackupScheduleListResponse,
  BackupScheduleResponse,
  CleanupSettingsResponse,
  CleanupTaskListResponse,
  DatabaseCollectionListResponse,
  MaintenanceOverviewResponse,
  MaintenanceRunListResponse,
  MaintenanceRunResponse,
  RetentionPreviewResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { maintenanceConfig, taskDefinition } from '../config/databaseMaintenance.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import { audit } from '../services/auditLog.ts';
import {
  deleteBackup,
  findBackup,
  listBackups,
  listDatabaseCollections,
  maintenanceOverview,
  openDownload,
  retentionPlan,
  startBackup,
  startRetention,
  startVerify,
  toBackup,
  updateBackup,
  type BackupProblem,
} from '../services/maintenance/backups.ts';
import { listTasks, startCleanup, startPreview, type CleanupProblem } from '../services/maintenance/cleanup.ts';
import { startRestore, type RestoreProblem } from '../services/maintenance/restore.ts';
import { createSchedule, deleteSchedule, listSchedules, updateSchedule } from '../services/maintenance/schedules.ts';
import { cleanupSettings, getRun, listRuns, recordEvent, saveCleanupSettings } from '../services/maintenance/state.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import {
  applyRetentionRequest,
  backupRequest,
  createBackupRequest,
  createScheduleRequest,
  executeCleanupRequest,
  listBackupsRequest,
  listRunsRequest,
  previewCleanupRequest,
  restoreBackupRequest,
  runRequest,
  scheduleRequest,
  updateBackupRequest,
  updateCleanupSettingsRequest,
  updateScheduleRequest,
} from '../validators/databaseMaintenanceValidator.ts';

// Database maintenance (docs/DATABASE_MAINTENANCE.md), admins only: /api/v1/admin/database. Heavy work (previews, clean-
// ups, backups, verification, restores, retention) runs in the background: these handlers check, start it and answer
// 202 with the run to follow (GET /runs/:id).

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const backupNotFound = (res: Response) => fail(res, 404, 'BACKUP_NOT_FOUND', 'Backup not found');
const busy = (res: Response) => fail(res, 409, 'MAINTENANCE_BUSY', 'Another maintenance job (backup, restore, clean-up or retention) is running. Try again when it has finished.');

const refuseCleanup = (res: Response, problem: CleanupProblem) => {
  switch (problem) {
    case 'busy':
      return busy(res);
    case 'disabled':
      return fail(res, 409, 'TASK_DISABLED', 'This clean-up task is switched off. Turn it on under Configure first.');
    case 'report_only':
      return fail(res, 409, 'TASK_REPORT_ONLY', 'This task only reports: it never deletes anything.');
    case 'preview_required':
      return fail(res, 409, 'PREVIEW_REQUIRED', 'Run a preview of this task first (at most 30 minutes before), then confirm the clean-up.');
  }
};

const refuseBackup = (res: Response, problem: BackupProblem, detail?: string) => {
  switch (problem) {
    case 'busy':
      return busy(res);
    case 'maintenance_mode':
      return fail(res, 503, 'MAINTENANCE_MODE', 'The database is being restored. Try again when the restore has finished.');
    case 'storage_unavailable':
      return fail(res, 503, 'BACKUP_STORAGE_UNAVAILABLE', detail === 'encryption' ? 'Cloudinary backups need BACKUP_ENCRYPTION_KEY on the server.' : 'This backup destination is not set up on the server.');
    case 'insufficient':
      return fail(res, 507, 'INSUFFICIENT_STORAGE', `Not enough free disk space for a backup (${detail}). Free some space or remove old backups.`);
    case 'no_collections':
      return validationError(res, { collections: 'None of these collections exist' });
  }
};

const refuseRestore = (res: Response, problem: RestoreProblem) => {
  switch (problem) {
    case 'not_found':
      return backupNotFound(res);
    case 'not_restorable':
      return fail(res, 409, 'BACKUP_NOT_RESTORABLE', 'Only completed, verified backups can be restored. Verify it first.');
    case 'busy':
      return busy(res);
    case 'disabled':
      return fail(res, 403, 'RESTORE_DISABLED', 'Restores from the dashboard are switched off on this server. Set DATABASE_RESTORE_ENABLED=true to allow them, or use the command line (docs/DATABASE_MAINTENANCE.md).');
  }
};

// ---------- Overview and runs ----------

// GET /api/v1/admin/database/overview
export const getOverview = async (_req: Request, res: Reply<MaintenanceOverviewResponse>) => {
  res.json({ success: true, overview: await maintenanceOverview() });
};

// GET /api/v1/admin/database/runs?kind=&taskId=&status=&page=&limit=
export const getRuns = async (req: Request, res: Reply<MaintenanceRunListResponse>) => {
  res.json({ success: true, ...(await listRuns(validated(req, listRunsRequest).query)) });
};

// GET /api/v1/admin/database/runs/:id
export const getRunById = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  const run = await getRun(validated(req, runRequest).params.id);
  if (!run) return fail(res, 404, 'RUN_NOT_FOUND', 'Run not found');
  res.json({ success: true, run });
};

// ---------- Clean-up ----------

// GET /api/v1/admin/database/cleanup/tasks
export const getCleanupTasks = async (_req: Request, res: Reply<CleanupTaskListResponse>) => {
  res.json({ success: true, tasks: await listTasks() });
};

// POST /api/v1/admin/database/cleanup/preview   { taskId }   Changes nothing.
export const postCleanupPreview = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  const { taskId } = validated(req, previewCleanupRequest).body;
  const result = await startPreview(taskId, 'manual', userId(req));
  // A preview of this task is already running: the answer is that one, to follow.
  if (!result.ok && !result.runId) return refuseCleanup(res, result.problem);
  const id = result.runId as string;
  if (result.ok) {
    audit(req, { action: 'database.cleanup_previewed', category: 'business', description: `Data clean-up preview: ${taskDefinition(taskId).name}`, resourceType: 'maintenance', resourceId: id, metadata: { taskId } });
  }
  res.status(202).json({ success: true, run: (await getRun(id))! });
};

// POST /api/v1/admin/database/cleanup/execute   { taskId, previewRunId, confirm: true }
export const postCleanupExecute = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  const { taskId, previewRunId } = validated(req, executeCleanupRequest).body;
  const result = await startCleanup(taskId, { previewRunId, trigger: 'manual', userId: userId(req) });
  if (!result.ok) return refuseCleanup(res, result.problem);
  res.status(202).json({ success: true, run: (await getRun(result.runId))! });
};

// GET /api/v1/admin/database/cleanup/history?taskId=&page=
export const getCleanupHistory = async (req: Request, res: Reply<MaintenanceRunListResponse>) => {
  const q = validated(req, listRunsRequest).query;
  const kind = q.kind === 'cleanup_preview' ? 'cleanup_preview' : 'cleanup';
  res.json({ success: true, ...(await listRuns({ ...q, kind })) });
};

// GET /api/v1/admin/database/cleanup/settings
export const getCleanupSettings = async (_req: Request, res: Reply<CleanupSettingsResponse>) => {
  res.json({ success: true, settings: await cleanupSettings() });
};

// PATCH /api/v1/admin/database/cleanup/settings   { tasks: { <taskId>: { enabled?, autoRun?, retentionDays? } } }
export const patchCleanupSettings = async (req: Request, res: Reply<CleanupSettingsResponse>) => {
  const { tasks } = validated(req, updateCleanupSettingsRequest).body;
  const { before, after } = await saveCleanupSettings(tasks, userId(req));
  const changed = Object.keys(tasks).filter((id) => JSON.stringify(before[id as keyof typeof before]) !== JSON.stringify(after[id as keyof typeof after]));
  if (changed.length) {
    const summary = changed.map((id) => `${id}: ${JSON.stringify(after[id as keyof typeof after])}`).join('; ');
    await recordEvent({ kind: 'settings', name: 'Clean-up settings changed', trigger: 'manual', userId: userId(req), summary });
    audit(req, { action: 'database.settings_updated', category: 'business', severity: 'low', description: `Clean-up settings changed (${changed.join(', ')})`, resourceType: 'maintenance', metadata: { changed: changed.join(',') } });
  }
  res.json({ success: true, settings: after });
};

// ---------- Backups ----------

// GET /api/v1/admin/database/collections
export const getCollections = async (_req: Request, res: Reply<DatabaseCollectionListResponse>) => {
  res.json({ success: true, collections: await listDatabaseCollections() });
};

// GET /api/v1/admin/database/backups?status=&type=&trigger=&from=&to=&sort=&sortOrder=&page=&limit=
export const getBackups = async (req: Request, res: Reply<BackupListResponse>) => {
  res.json({ success: true, ...(await listBackups(validated(req, listBackupsRequest).query)) });
};

// POST /api/v1/admin/database/backups   { type, collections?, name?, destination? }
export const postBackup = async (req: Request, res: Reply<BackupResponse>) => {
  const body = validated(req, createBackupRequest).body;
  const result = await startBackup({ ...body, trigger: 'manual', userId: userId(req) });
  if (!result.ok) return refuseBackup(res, result.problem, result.detail);
  res.status(202).json({ success: true, backup: result.backup });
};

// GET /api/v1/admin/database/backups/:id
export const getBackupById = async (req: Request, res: Reply<BackupResponse>) => {
  const doc = await findBackup(validated(req, backupRequest).params.id);
  if (!doc) return backupNotFound(res);
  res.json({ success: true, backup: toBackup(doc) });
};

// PATCH /api/v1/admin/database/backups/:id   { protected?, name? }
export const patchBackup = async (req: Request, res: Reply<BackupResponse>) => {
  const { params, body } = validated(req, updateBackupRequest);
  const backup = await updateBackup(params.id, body);
  if (!backup) return backupNotFound(res);
  audit(req, {
    action: 'database.backup_updated',
    category: 'security',
    severity: 'low',
    description: body.protected !== undefined ? `Database backup “${backup.name}” ${body.protected ? 'protected' : 'no longer protected'}` : `Database backup renamed to “${backup.name}”`,
    resourceType: 'backup',
    resourceId: params.id,
  });
  res.json({ success: true, backup });
};

// POST /api/v1/admin/database/backups/:id/verify
export const postVerifyBackup = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  const { id } = validated(req, backupRequest).params;
  const result = await startVerify(id, 'manual', userId(req));
  if (!result.ok) return result.problem === 'not_found' ? backupNotFound(res) : fail(res, 409, 'BACKUP_NOT_RESTORABLE', 'This backup can’t be verified now: it is being written or restored, or has failed.');
  res.status(202).json({ success: true, run: (await getRun(result.runId))! });
};

// GET /api/v1/admin/database/backups/:id/download   The backup file itself (encrypted when encryption is on).
export const downloadBackup = async (req: Request, res: Response) => {
  const { id } = validated(req, backupRequest).params;
  const result = await openDownload(id);
  if (!result.ok) {
    if (result.problem === 'not_found') return backupNotFound(res);
    if (result.problem === 'missing') return fail(res, 410, 'BACKUP_FILE_MISSING', 'The backup file is missing from its storage.');
    return fail(res, 409, 'BACKUP_NOT_RESTORABLE', 'Only completed backups can be downloaded.');
  }
  await recordEvent({ kind: 'download', name: `Downloaded ${result.name}`, trigger: 'manual', userId: userId(req), backupId: id, summary: `${(result.size / 1048576).toFixed(1)} MB` });
  audit(req, { action: 'database.backup_downloaded', category: 'security', severity: 'high', description: `Database backup “${result.name}” downloaded`, resourceType: 'backup', resourceId: id });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(result.size));
  res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  const stream = fs.createReadStream(result.file);
  const cleanup = () => void result.done().catch(() => {});
  stream.on('close', cleanup);
  stream.on('error', () => {
    if (!res.headersSent) fail(res, 500, 'INTERNAL_ERROR', 'The backup file couldn’t be read.');
    else res.destroy();
  });
  stream.pipe(res);
};

// DELETE /api/v1/admin/database/backups/:id
export const removeBackup = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, backupRequest).params;
  const result = await deleteBackup(id, userId(req));
  if (!result.ok) {
    switch (result.problem) {
      case 'not_found':
        return backupNotFound(res);
      case 'protected':
        return fail(res, 409, 'BACKUP_PROTECTED', 'This backup is protected. Remove the protection first.');
      case 'in_use':
        return fail(res, 409, 'BACKUP_NOT_RESTORABLE', 'This backup is being written or restored.');
      case 'last_verified':
        return fail(res, 409, 'BACKUP_PROTECTED', 'This is the newest verified backup: make a newer one before deleting it.');
      case 'busy':
        return busy(res);
    }
  }
  audit(req, { action: 'database.backup_deleted', category: 'security', severity: 'medium', description: `Database backup “${result.name}” deleted`, resourceType: 'backup', resourceId: id });
  res.json({ success: true, message: 'Backup deleted' });
};

// POST /api/v1/admin/database/backups/:id/restore   { confirm: true, confirmText: <id>, password?, preRestoreBackup? }
export const postRestore = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  const { params, body } = validated(req, restoreBackupRequest);
  const cfg = maintenanceConfig();
  if (body.confirmText !== params.id) return fail(res, 400, 'RESTORE_CONFIRMATION_FAILED', 'Type the backup id exactly to confirm the restore.', { errors: { confirmText: 'Doesn’t match the backup id' } });
  if (cfg.production) {
    // Production: the admin's password again, and always a backup of the current data first.
    if (!body.password) return validationError(res, { password: 'Enter your password to restore in production' });
    const admin = (await User.findById(userId(req)).select('+password')) as unknown as { comparePassword(p: string): Promise<boolean> } | null;
    if (!admin || !(await admin.comparePassword(body.password))) {
      audit(req, { action: 'database.restore_started', category: 'security', severity: 'high', status: 'FAILED', description: 'Database restore refused: wrong password', resourceType: 'backup', resourceId: params.id });
      return fail(res, 400, 'RESTORE_CONFIRMATION_FAILED', 'Password is incorrect.', { errors: { password: 'Password is incorrect' } });
    }
  }
  const result = await startRestore({ backupId: params.id, userId: userId(req), trigger: 'manual', preRestoreBackup: cfg.production ? true : body.preRestoreBackup });
  if (!result.ok) return refuseRestore(res, result.problem);
  res.status(202).json({ success: true, run: (await getRun(result.runId))! });
};

// GET /api/v1/admin/database/restores/history
export const getRestoreHistory = async (req: Request, res: Reply<MaintenanceRunListResponse>) => {
  const q = validated(req, listRunsRequest).query;
  res.json({ success: true, ...(await listRuns({ ...q, kind: 'restore' })) });
};

// ---------- Retention ----------

// GET /api/v1/admin/database/retention/preview   Changes nothing.
export const getRetentionPreview = async (_req: Request, res: Reply<RetentionPreviewResponse>) => {
  res.json({ success: true, retention: await retentionPlan() });
};

// POST /api/v1/admin/database/retention/apply   { confirm: true }
export const postRetentionApply = async (req: Request, res: Reply<MaintenanceRunResponse>) => {
  validated(req, applyRetentionRequest);
  const result = await startRetention(userId(req));
  if (!result.ok) return busy(res);
  res.status(202).json({ success: true, run: (await getRun(result.runId))! });
};

// ---------- Schedules ----------

// GET /api/v1/admin/database/schedules
export const getSchedules = async (_req: Request, res: Reply<BackupScheduleListResponse>) => {
  res.json({ success: true, ...(await listSchedules()) });
};

const scheduleUnavailable = (res: Response) => fail(res, 503, 'BACKUP_STORAGE_UNAVAILABLE', 'This backup destination is not set up on the server.');

// POST /api/v1/admin/database/schedules
export const postSchedule = async (req: Request, res: Reply<BackupScheduleResponse>) => {
  const { body } = validated(req, createScheduleRequest);
  const result = await createSchedule(body, userId(req));
  if (!result.ok) return scheduleUnavailable(res);
  audit(req, { action: 'database.schedule_created', category: 'business', description: `Backup schedule “${body.name}” created`, resourceType: 'schedule', resourceId: result.schedule.id, metadata: { frequency: body.frequency, time: body.time, timezone: body.timezone, keepLast: body.keepLast } });
  res.status(201).json({ success: true, schedule: result.schedule });
};

// PATCH /api/v1/admin/database/schedules/:id
export const patchSchedule = async (req: Request, res: Reply<BackupScheduleResponse>) => {
  const { params, body } = validated(req, updateScheduleRequest);
  const result = await updateSchedule(params.id, body, userId(req));
  if (!result.ok) return result.problem === 'not_found' ? fail(res, 404, 'SCHEDULE_NOT_FOUND', 'Schedule not found') : scheduleUnavailable(res);
  audit(req, { action: 'database.schedule_updated', category: 'business', description: `Backup schedule “${body.name}” changed`, resourceType: 'schedule', resourceId: params.id, metadata: { enabled: body.enabled, frequency: body.frequency, time: body.time, keepLast: body.keepLast } });
  res.json({ success: true, schedule: result.schedule });
};

// DELETE /api/v1/admin/database/schedules/:id   Its backups stay.
export const removeSchedule = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, scheduleRequest).params;
  const result = await deleteSchedule(id, userId(req));
  if (!result) return fail(res, 404, 'SCHEDULE_NOT_FOUND', 'Schedule not found');
  audit(req, { action: 'database.schedule_deleted', category: 'business', severity: 'low', description: `Backup schedule “${result.name}” deleted`, resourceType: 'schedule', resourceId: id });
  res.json({ success: true, message: 'Schedule deleted' });
};
