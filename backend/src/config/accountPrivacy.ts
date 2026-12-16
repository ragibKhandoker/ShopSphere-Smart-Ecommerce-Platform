import { intFromEnv } from '../utils/otp.ts';

// Settings of data downloads and account closing (docs/ACCOUNT_DATA.md). Read on every use, so tests can
// change them.
//
//   ACCOUNT_DELETION_GRACE_DAYS       days between closing and deletion; 0 deletes at the next run (default 30)
//   ACCOUNT_DELETION_REMINDER_DAYS    reminder email this many days before deletion; 0: none (default 7)
//   DATA_EXPORT_TTL_HOURS             hours a finished export can be downloaded (default 48)
//   DATA_EXPORT_DAILY_LIMIT           exports per account per 24 hours (default 3)
//   ACCOUNT_JOBS_INTERVAL_SECONDS     how often the background jobs look for work (default 60)

export const accountPrivacyConfig = () => ({
  graceDays: intFromEnv('ACCOUNT_DELETION_GRACE_DAYS', 30, 0, 365),
  reminderDays: intFromEnv('ACCOUNT_DELETION_REMINDER_DAYS', 7, 0, 60),
  exportTtlHours: intFromEnv('DATA_EXPORT_TTL_HOURS', 48, 1, 24 * 14),
  exportsPerDay: intFromEnv('DATA_EXPORT_DAILY_LIMIT', 3, 1, 50),
  jobIntervalMs: intFromEnv('ACCOUNT_JOBS_INTERVAL_SECONDS', 60, 5, 3600) * 1000,
  /** A file bigger than this fails with EXPORT_TOO_LARGE: it is kept in one MongoDB document (16 MB). */
  maxExportBytes: 15 * 1024 * 1024,
  /** Minutes the token from a refused sign-in can cancel the deletion. */
  restoreTokenMinutes: 15,
  /** A job that hasn't finished in this time is taken over by the next run (the server stopped). */
  lockMs: 10 * 60_000,
  /** Automatic tries of a deletion before it waits for an admin. */
  maxDeletionAttempts: 3,
});

export const CLOSURE_PHRASE = 'DELETE MY ACCOUNT';
