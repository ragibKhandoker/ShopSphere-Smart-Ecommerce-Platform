import { Router } from 'express';
import {
  downloadBackup,
  getBackupById,
  getBackups,
  getCleanupHistory,
  getCleanupSettings,
  getCleanupTasks,
  getCollections,
  getOverview,
  getRestoreHistory,
  getRetentionPreview,
  getRunById,
  getRuns,
  getSchedules,
  patchBackup,
  patchCleanupSettings,
  patchSchedule,
  postBackup,
  postCleanupExecute,
  postCleanupPreview,
  postRestore,
  postRetentionApply,
  postSchedule,
  postVerifyBackup,
  removeBackup,
  removeSchedule,
} from '../controllers/databaseMaintenanceController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { backupDownloadLimiter, maintenanceJobLimiter, maintenanceWriteLimiter, databaseRestoreLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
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

// Database maintenance (docs/DATABASE_MAINTENANCE.md): data clean-up, backups, restores and schedules. Admins only, every
// route; nothing here takes a path, a command or a file from the request: backups are named by id, tasks by name.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/overview', getOverview);
router.get('/runs', validateRequest(listRunsRequest), getRuns);
router.get('/runs/:id', validateRequest(runRequest), getRunById);

// Clean-up
router.get('/cleanup/tasks', getCleanupTasks);
router.post('/cleanup/preview', maintenanceWriteLimiter, validateRequest(previewCleanupRequest), postCleanupPreview);
router.post('/cleanup/execute', maintenanceJobLimiter, validateRequest(executeCleanupRequest), postCleanupExecute);
router.get('/cleanup/history', validateRequest(listRunsRequest), getCleanupHistory);
router.get('/cleanup/settings', getCleanupSettings);
router.patch('/cleanup/settings', maintenanceWriteLimiter, validateRequest(updateCleanupSettingsRequest), patchCleanupSettings);

// Backups
router.get('/collections', getCollections);
router.get('/backups', validateRequest(listBackupsRequest), getBackups);
router.post('/backups', maintenanceJobLimiter, validateRequest(createBackupRequest), postBackup);
router.get('/backups/:id', validateRequest(backupRequest), getBackupById);
router.patch('/backups/:id', maintenanceWriteLimiter, validateRequest(updateBackupRequest), patchBackup);
router.post('/backups/:id/verify', maintenanceWriteLimiter, validateRequest(backupRequest), postVerifyBackup);
router.get('/backups/:id/download', backupDownloadLimiter, validateRequest(backupRequest), downloadBackup);
router.delete('/backups/:id', maintenanceWriteLimiter, validateRequest(backupRequest), removeBackup);

// Restores
router.post('/backups/:id/restore', databaseRestoreLimiter, validateRequest(restoreBackupRequest), postRestore);
router.get('/restores/history', validateRequest(listRunsRequest), getRestoreHistory);

// Retention
router.get('/retention/preview', getRetentionPreview);
router.post('/retention/apply', maintenanceJobLimiter, validateRequest(applyRetentionRequest), postRetentionApply);

// Schedules
router.get('/schedules', getSchedules);
router.post('/schedules', maintenanceWriteLimiter, validateRequest(createScheduleRequest), postSchedule);
router.patch('/schedules/:id', maintenanceWriteLimiter, validateRequest(updateScheduleRequest), patchSchedule);
router.delete('/schedules/:id', maintenanceWriteLimiter, validateRequest(scheduleRequest), removeSchedule);

export default router;
