// Account data download and account closing (docs/ACCOUNT_DATA.md).
//
//   /api/v1/account/data-export…   a copy of everything the account has, as JSON, CSV or a ZIP of both
//   /api/v1/account/closure…       closing the account: a grace period, then deletion or anonymization
//   /api/v1/admin/account-deletions…  admins follow the deletions and retry failed ones
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';
import type { TwoFactorChallengeInfo } from './auth.ts';

// ---------- Data export ----------

/** json: one JSON file. csv: a ZIP of CSV files, one per kind of data. zip: both in one ZIP. */
export type DataExportFormat = 'json' | 'csv' | 'zip';

/** expired: the file was deleted after its download period; ask for a new one. */
export type DataExportStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'expired';

export interface DataExport {
  id: string;
  format: DataExportFormat;
  status: DataExportStatus;
  requestedAt: IsoDate;
  completedAt: IsoDate | null;
  /** Completed: the file can be downloaded until then. */
  expiresAt: IsoDate | null;
  fileName: string | null;
  /** Bytes. */
  size: number | null;
  downloadCount: number;
  /** Failed: a safe reason, e.g. EXPORT_TOO_LARGE. */
  errorCode: string | null;
}

/** POST /api/v1/account/data-export */
export interface DataExportRequest {
  format: DataExportFormat;
}

export interface DataExportLimits {
  /** Hours a finished file can be downloaded. */
  downloadHours: number;
  /** Exports per 24 hours. */
  perDay: number;
  /** Exports asked for in the last 24 hours. */
  usedToday: number;
}

export type DataExportResponse = ApiOk<{ export: DataExport; message: string }>;
/** GET /api/v1/account/data-export/status: the newest export, or null. */
export type DataExportStatusResponse = ApiOk<{ export: DataExport | null; limits: DataExportLimits }>;
/** GET /api/v1/account/data-export/history: the last 20. */
export type DataExportHistoryResponse = ApiOk<{ exports: DataExport[] }>;

// ---------- Account closure ----------

export type ClosureDependencyType =
  | 'open_orders'
  | 'pending_refunds'
  | 'unpaid_orders'
  | 'open_cancel_requests'
  | 'seller_orders'
  | 'admin_account';

/** Something that must be settled before the account can be closed. */
export interface ClosureDependency {
  type: ClosureDependencyType;
  /** Written for the user. */
  title: string;
  message: string;
  count: number;
  /** Order numbers it is about (up to 10). */
  orderNumbers: string[];
  /** Where to settle it, e.g. "/my-orders". */
  link: string | null;
}

/** How this account proves it is its owner before closing. */
export interface ClosureVerification {
  /** The account has a password: it must be entered. */
  password: boolean;
  /** An emailed code is needed: two-step sign-in is on, or the account has no password (Google). */
  emailCode: boolean;
}

/** What closing keeps, and why: shown before the user decides. */
export interface RetainedCategory {
  title: string;
  description: string;
}

/** GET /api/v1/account/closure/dependencies */
export interface ClosureCheck {
  canClose: boolean;
  dependencies: ClosureDependency[];
  verification: ClosureVerification;
  graceDays: number;
  /** When the account would be deleted if closed now. */
  scheduledDeletionAt: IsoDate;
  retained: RetainedCategory[];
  deleted: string[];
}
export type ClosureCheckResponse = ApiOk<ClosureCheck>;

/** POST /api/v1/account/closure/code: an emailed code, when verification.emailCode is true. */
export type ClosureCodeResponse = ApiOk<{ message: string; data: { challenge: TwoFactorChallengeInfo } }>;

/** POST /api/v1/account/closure/request */
export interface ClosureRequest {
  /** Exactly "DELETE MY ACCOUNT". */
  confirmation: string;
  /** The user ticked "I understand…". */
  acknowledged: true;
  password?: string;
  challengeToken?: string;
  code?: string;
  reason?: ClosureReason;
  /** "Something else": up to 300 characters. */
  reasonText?: string;
}

export type ClosureReason = 'not_using' | 'privacy' | 'other_account' | 'bad_experience' | 'too_many_emails' | 'other';

export type DeletionStatus = 'pending' | 'processing' | 'cancelled' | 'completed' | 'failed';

export interface ClosureStatus {
  status: DeletionStatus;
  requestedAt: IsoDate;
  scheduledDeletionAt: IsoDate;
  cancelledAt: IsoDate | null;
  completedAt: IsoDate | null;
}

export type ClosureRequestResponse = ApiOk<{ message: string; closure: ClosureStatus }>;
/** GET /api/v1/account/closure/status: the latest closure request of this account, or null. */
export type ClosureStatusResponse = ApiOk<{ closure: ClosureStatus | null; graceDays: number }>;

/** POST /api/v1/account/closure/cancel: from the sign-in page, with the token its refusal gave. */
export interface CancelClosureRequest {
  restoreToken: string;
}
export type CancelClosureResponse = ApiOk<{ message: string; email: string }>;

/**
 * The refusal of a sign-in (403 ACCOUNT_PENDING_DELETION) to an account that is waiting to be deleted:
 * the identity was checked, so it carries a short-lived token that can cancel the deletion.
 */
export interface PendingDeletionInfo {
  scheduledDeletionAt: IsoDate;
  restoreToken: string;
  /** Minutes the token works. */
  restoreTokenMinutes: number;
  /** Partly hidden, e.g. "ra***@gmail.com". */
  email: string;
}

// ---------- Admin ----------

export type DeletionStep =
  | 'sessions'
  | 'security'
  | 'shopping'
  | 'reviews'
  | 'messages'
  | 'notifications'
  | 'exports'
  | 'store'
  | 'orders'
  | 'emails'
  | 'profile';

export type DeletionEventType = 'requested' | 'reminder_sent' | 'cancelled' | 'started' | 'step_done' | 'completed' | 'failed' | 'retried';

export interface DeletionEvent {
  type: DeletionEventType;
  at: IsoDate;
  actor: 'user' | 'system' | 'admin';
  /** The admin's name, for retries. */
  adminName: string | null;
  step: DeletionStep | null;
  /** Records changed by a step, or a safe error code. */
  detail: string | null;
}

export interface AdminDeletionRequest {
  id: string;
  /** The last 8 characters of the account id: enough to tell them apart, not a way to find the person. */
  userRef: string;
  role: string;
  status: DeletionStatus;
  requestedAt: IsoDate;
  scheduledDeletionAt: IsoDate;
  completedAt: IsoDate | null;
  cancelledAt: IsoDate | null;
  attempts: number;
  lastErrorCode: string | null;
  /** Failed and safe to try again. */
  canRetry: boolean;
  stepsDone: number;
  stepsTotal: number;
}

export interface AdminDeletionDetail extends AdminDeletionRequest {
  reason: ClosureReason | null;
  steps: { step: DeletionStep; doneAt: IsoDate | null; count: number | null }[];
  events: DeletionEvent[];
}

export interface AdminDeletionQuery {
  status?: 'all' | DeletionStatus;
  search?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface AdminDeletionStats {
  total: number;
  pending: number;
  processing: number;
  completed: number;
  cancelled: number;
  failed: number;
  graceDays: number;
}

export type AdminDeletionListResponse = PaginatedResponse<'requests', AdminDeletionRequest>;
export type AdminDeletionResponse = ApiOk<{ request: AdminDeletionDetail }>;
export type AdminDeletionStatsResponse = ApiOk<{ stats: AdminDeletionStats }>;
export type AdminDeletionRetryResponse = ApiOk<{ message: string; request: AdminDeletionDetail }>;
