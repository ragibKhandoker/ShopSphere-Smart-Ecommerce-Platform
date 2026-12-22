// Database maintenance (/api/v1/admin/database): admins only, checked by the server on every call. Heavy work
// (previews, clean-ups, backups, verifications, restores, retention) answers 202 with a run to poll.
import type {
  ApiMessage,
  BackupListQuery,
  BackupListResponse,
  BackupResponse,
  BackupScheduleListResponse,
  BackupScheduleResponse,
  CleanupExecuteRequest,
  CleanupSettingsResponse,
  CleanupTaskId,
  CleanupTaskListResponse,
  CreateBackupRequest,
  DatabaseCollectionListResponse,
  MaintenanceOverviewResponse,
  MaintenanceRunListResponse,
  MaintenanceRunQuery,
  MaintenanceRunResponse,
  RestoreBackupRequest,
  RetentionPreviewResponse,
  SaveBackupScheduleRequest,
  UpdateBackupRequest,
  UpdateCleanupSettingsRequest,
} from '@shopsphere/shared';
import { request, requestFile, send, toQuery } from './client.ts';

const BASE = '/admin/database';
const id = (value: string) => encodeURIComponent(value);

export const databaseMaintenanceApi = {
  overview: () => request<MaintenanceOverviewResponse>(`${BASE}/overview`),
  runs: (query: MaintenanceRunQuery = {}) => request<MaintenanceRunListResponse>(`${BASE}/runs${toQuery(query)}`),
  run: (runId: string) => request<MaintenanceRunResponse>(`${BASE}/runs/${id(runId)}`),

  cleanupTasks: () => request<CleanupTaskListResponse>(`${BASE}/cleanup/tasks`),
  previewCleanup: (taskId: CleanupTaskId) => send<MaintenanceRunResponse>('POST', `${BASE}/cleanup/preview`, { taskId }),
  executeCleanup: (body: CleanupExecuteRequest) => send<MaintenanceRunResponse>('POST', `${BASE}/cleanup/execute`, body),
  cleanupHistory: (query: MaintenanceRunQuery = {}) => request<MaintenanceRunListResponse>(`${BASE}/cleanup/history${toQuery(query)}`),
  cleanupSettings: () => request<CleanupSettingsResponse>(`${BASE}/cleanup/settings`),
  updateCleanupSettings: (body: UpdateCleanupSettingsRequest) => send<CleanupSettingsResponse>('PATCH', `${BASE}/cleanup/settings`, body),

  collections: () => request<DatabaseCollectionListResponse>(`${BASE}/collections`),
  backups: (query: BackupListQuery = {}) => request<BackupListResponse>(`${BASE}/backups${toQuery(query)}`),
  createBackup: (body: CreateBackupRequest) => send<BackupResponse>('POST', `${BASE}/backups`, body),
  backup: (backupId: string) => request<BackupResponse>(`${BASE}/backups/${id(backupId)}`),
  updateBackup: (backupId: string, body: UpdateBackupRequest) => send<BackupResponse>('PATCH', `${BASE}/backups/${id(backupId)}`, body),
  verifyBackup: (backupId: string) => send<MaintenanceRunResponse>('POST', `${BASE}/backups/${id(backupId)}/verify`),
  downloadBackup: (backupId: string) => requestFile(`${BASE}/backups/${id(backupId)}/download`),
  deleteBackup: (backupId: string) => send<ApiMessage>('DELETE', `${BASE}/backups/${id(backupId)}`),
  restoreBackup: (backupId: string, body: RestoreBackupRequest) => send<MaintenanceRunResponse>('POST', `${BASE}/backups/${id(backupId)}/restore`, body),
  restoreHistory: (query: MaintenanceRunQuery = {}) => request<MaintenanceRunListResponse>(`${BASE}/restores/history${toQuery(query)}`),

  retentionPreview: () => request<RetentionPreviewResponse>(`${BASE}/retention/preview`),
  applyRetention: () => send<MaintenanceRunResponse>('POST', `${BASE}/retention/apply`, { confirm: true }),

  schedules: () => request<BackupScheduleListResponse>(`${BASE}/schedules`),
  createSchedule: (body: SaveBackupScheduleRequest) => send<BackupScheduleResponse>('POST', `${BASE}/schedules`, body),
  updateSchedule: (scheduleId: string, body: SaveBackupScheduleRequest) => send<BackupScheduleResponse>('PATCH', `${BASE}/schedules/${id(scheduleId)}`, body),
  deleteSchedule: (scheduleId: string) => send<ApiMessage>('DELETE', `${BASE}/schedules/${id(scheduleId)}`),
};
