// Database maintenance (docs/DATABASE_MAINTENANCE.md): data clean-up, backups, restores and their schedules.
// Admins only, under /api/v1/admin/database.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

// ---------- Clean-up ----------

/** Every clean-up task the API knows. Only data that exists in ShopSphere has a task. */
export type CleanupTaskId =
  | 'expired_sessions'
  | 'expired_tokens'
  | 'old_read_notifications'
  | 'orphaned_wishlist_items'
  | 'orphaned_cart_items'
  | 'orphaned_local_uploads'
  | 'expired_promotions';

export type CleanupCategory = 'authentication' | 'notifications' | 'orphaned' | 'files' | 'promotions';

export interface CleanupTaskSettings {
  enabled: boolean;
  /** Runs by itself on its schedule (also needs `enabled`). */
  autoRun: boolean;
  /** Days to keep; null for tasks whose rule is the record's own expiry time. */
  retentionDays: number | null;
}

/** One line of a preview or a run: per collection (or the upload folder). */
export interface CleanupTarget {
  /** Collection name, or "uploads/products" for files. */
  target: string;
  label: string;
  scanned: number;
  eligible: number;
  /** Kept on purpose, with the reason. */
  excluded: number;
  excludedReason: string | null;
  deleted: number;
  /** Estimated bytes freed, when it can be measured. */
  estimatedBytes: number | null;
  /** Up to 5 examples of what would go (ids or file names only, never contents). */
  samples: string[];
}

export interface CleanupReport {
  targets: CleanupTarget[];
  scanned: number;
  eligible: number;
  excluded: number;
  deleted: number;
  skipped: number;
  errors: string[];
  estimatedBytes: number | null;
  risks: string[];
}

export interface CleanupTask {
  id: CleanupTaskId;
  name: string;
  category: CleanupCategory;
  description: string;
  /** What decides what goes, in words: "Read more than 90 days ago; unread, order, payment and security notices kept". */
  policy: string;
  /** Report-only tasks preview what could go but never delete. */
  reportOnly: boolean;
  /** Retention limits, when the task has a retention period. */
  retention: { min: number; max: number; default: number } | null;
  /** How often it runs when autoRun is on. */
  frequency: 'daily' | 'weekly';
  settings: CleanupTaskSettings;
  /** From the latest finished preview. */
  lastPreview: { runId: string; at: IsoDate; eligible: number } | null;
  lastRun: { runId: string; at: IsoDate; status: MaintenanceRunStatus; deleted: number } | null;
}

export type CleanupTaskListResponse = ApiOk<{ tasks: CleanupTask[] }>;

export interface CleanupPreviewRequest {
  taskId: CleanupTaskId;
}

export interface CleanupExecuteRequest {
  taskId: CleanupTaskId;
  /** The preview this run follows: finished, for the same task, at most 30 minutes old. */
  previewRunId: string;
  confirm: true;
}

export interface CleanupSettingsResponse extends ApiOk<{ settings: Record<CleanupTaskId, CleanupTaskSettings> }> {}

export interface UpdateCleanupSettingsRequest {
  tasks: Partial<Record<CleanupTaskId, Partial<CleanupTaskSettings>>>;
}

// ---------- Runs (history of every operation) ----------

export type MaintenanceRunKind =
  | 'cleanup_preview'
  | 'cleanup'
  | 'backup'
  | 'verify'
  | 'restore'
  | 'retention_preview'
  | 'retention'
  | 'download'
  | 'delete'
  | 'settings'
  | 'schedule';

export type MaintenanceRunStatus = 'running' | 'completed' | 'partial' | 'failed';
export type MaintenanceTrigger = 'manual' | 'scheduled' | 'cli' | 'system';

export interface MaintenanceRun {
  id: string;
  kind: MaintenanceRunKind;
  name: string;
  taskId: CleanupTaskId | null;
  backupId: string | null;
  trigger: MaintenanceTrigger;
  initiatedBy: { id: string; name: string } | null;
  status: MaintenanceRunStatus;
  startedAt: IsoDate;
  completedAt: IsoDate | null;
  durationMs: number | null;
  /** A short summary, e.g. "120 deleted, 3 skipped". */
  summary: string;
  progress: { done: number; total: number; step: string } | null;
  errorSummary: string | null;
  /** Clean-ups and their previews. */
  report: CleanupReport | null;
  /** Retention previews and runs: the backups that go or went. */
  retention: RetentionReport | null;
}

export type MaintenanceRunResponse = ApiOk<{ run: MaintenanceRun }>;
export type MaintenanceRunListResponse = PaginatedResponse<'runs', MaintenanceRun>;

export interface MaintenanceRunQuery {
  kind?: MaintenanceRunKind | 'all';
  taskId?: CleanupTaskId;
  status?: MaintenanceRunStatus | 'all';
  page?: number;
  limit?: number;
}

// ---------- Backups ----------

export type BackupType = 'full' | 'selective';
export type BackupTrigger = 'manual' | 'scheduled' | 'pre_restore' | 'cli' | 'imported';
export type BackupStatus = 'pending' | 'running' | 'completed' | 'verification_failed' | 'failed' | 'restoring' | 'restored' | 'deleted';
export type BackupDestination = 'local' | 'cloudinary';

export interface BackupCollectionInfo {
  name: string;
  documents: number;
  indexes: number;
}

export interface BackupVerification {
  ok: boolean;
  checkedAt: IsoDate;
  /** Each check and whether it passed. */
  checks: { name: string; ok: boolean; detail: string }[];
}

export interface Backup {
  /** bk_YYYYMMDD_HHMMSS_xxxxxx: the only way a backup is named in a request. */
  id: string;
  name: string;
  type: BackupType;
  trigger: BackupTrigger;
  status: BackupStatus;
  verified: boolean;
  verification: BackupVerification | null;
  destination: BackupDestination;
  /** Safe to show: "Server disk (backups folder)" or "Cloudinary (private)". Never a path. */
  locationLabel: string;
  encrypted: boolean;
  protected: boolean;
  sizeBytes: number | null;
  documents: number | null;
  collections: BackupCollectionInfo[];
  /** Selective backups: the collections chosen. */
  selected: string[];
  /** "snapshot": one consistent moment (replica set); "best-effort": collection by collection. */
  consistency: 'snapshot' | 'best-effort' | null;
  appVersion: string;
  mongoVersion: string | null;
  scheduleId: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: IsoDate;
  startedAt: IsoDate | null;
  completedAt: IsoDate | null;
  lastRestoredAt: IsoDate | null;
  error: string | null;
  progress: { done: number; total: number; step: string } | null;
}

export type BackupResponse = ApiOk<{ backup: Backup }>;
export type BackupListResponse = PaginatedResponse<'backups', Backup>;

export interface BackupListQuery {
  status?: BackupStatus | 'all';
  type?: BackupType | 'all';
  trigger?: BackupTrigger | 'all';
  from?: string;
  to?: string;
  sort?: 'createdAt' | 'sizeBytes' | 'name';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface CreateBackupRequest {
  type: BackupType;
  /** Selective backups: the collections to include. */
  collections?: string[];
  name?: string;
  destination?: BackupDestination;
}

export interface RestoreBackupRequest {
  confirm: true;
  /** The backup's id, typed by the admin. */
  confirmText: string;
  /** Production: the admin's password. */
  password?: string;
  /** Make a full backup of the current data first (default true; required in production). */
  preRestoreBackup?: boolean;
}

export interface UpdateBackupRequest {
  protected?: boolean;
  name?: string;
}

export interface DatabaseCollectionOption {
  name: string;
  documents: number;
  sizeBytes: number | null;
  /** Orders, payments, coupons and the like: a selective backup without them is flagged. */
  critical: boolean;
}

export type DatabaseCollectionListResponse = ApiOk<{ collections: DatabaseCollectionOption[] }>;

// ---------- Schedules and retention ----------

export type BackupFrequency = 'daily' | 'weekly' | 'monthly';

export interface BackupSchedule {
  id: string;
  name: string;
  enabled: boolean;
  frequency: BackupFrequency;
  /** HH:MM, 24 hours, in `timezone`. */
  time: string;
  timezone: string;
  /** Weekly: 0 (Sunday) to 6. */
  dayOfWeek: number | null;
  /** Monthly: 1 to 28. */
  dayOfMonth: number | null;
  type: BackupType;
  collections: string[];
  destination: BackupDestination;
  /** How many of this schedule's verified backups to keep. */
  keepLast: number;
  nextRunAt: IsoDate | null;
  lastRunAt: IsoDate | null;
  lastStatus: 'completed' | 'failed' | null;
  lastError: string | null;
  createdAt: IsoDate;
}

export type BackupScheduleListResponse = ApiOk<{ schedules: BackupSchedule[]; timezones: string[] }>;
export type BackupScheduleResponse = ApiOk<{ schedule: BackupSchedule }>;

export interface SaveBackupScheduleRequest {
  name: string;
  enabled: boolean;
  frequency: BackupFrequency;
  time: string;
  timezone: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  type: BackupType;
  collections?: string[];
  destination: BackupDestination;
  keepLast: number;
}

export interface RetentionItem {
  id: string;
  name: string;
  createdAt: IsoDate;
  sizeBytes: number | null;
  reason: string;
}

export interface RetentionReport {
  remove: RetentionItem[];
  keep: RetentionItem[];
  freedBytes: number;
}

export type RetentionPreviewResponse = ApiOk<{ retention: RetentionReport }>;

// ---------- Overview ----------

export interface MaintenanceOverview {
  lastSuccessfulBackup: { id: string; name: string; at: IsoDate; verified: boolean } | null;
  availableBackups: number;
  storageUsedBytes: number;
  lastCleanup: { at: IsoDate; status: MaintenanceRunStatus; name: string } | null;
  pendingScheduledBackups: number;
  nextScheduledBackup: IsoDate | null;
  /** Failed runs in the last 30 days. */
  failedJobs: number;
  /** Something heavy is running: backup, restore, clean-up or retention. */
  busy: { kind: MaintenanceRunKind; name: string; runId: string; startedAt: IsoDate } | null;
  maintenanceMode: boolean;
  config: {
    environment: string;
    destinations: BackupDestination[];
    defaultDestination: BackupDestination;
    encryption: boolean;
    restoreEnabled: boolean;
    /** Production: restores need the admin's password and a fresh backup first. */
    production: boolean;
    freeDiskBytes: number | null;
  };
}

export type MaintenanceOverviewResponse = ApiOk<{ overview: MaintenanceOverview }>;
