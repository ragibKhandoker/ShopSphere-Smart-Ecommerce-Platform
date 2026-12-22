// Database maintenance settings (docs/DATABASE_MAINTENANCE.md). Read from the environment on every call, so tests and a
// restart pick up changes. Secrets (the encryption key) are only ever read here and never logged or sent.
//
//   BACKUP_DIR                      where backups are written. Default backend/backups. Never inside the uploads
//                                   folder or anything served to browsers. In production: a persistent disk.
//   BACKUP_DESTINATION              local (default) or cloudinary (private, needs BACKUP_ENCRYPTION_KEY).
//   BACKUP_ENCRYPTION_KEY           32 bytes as 64 hex characters (or base64): backups are encrypted (AES-256-GCM).
//                                   Keep a copy somewhere safe: without it a backup can't be restored.
//   BACKUP_MIN_FREE_MB              free disk space that must be left after a backup (default 200).
//   BACKUP_RETRY_LIMIT              tries again after a scheduled backup failed (default 2, every 15 minutes).
//   PRE_RESTORE_BACKUP_KEEP_DAYS    days the backups made before a restore are kept (default 14).
//   DATABASE_RESTORE_ENABLED        restores from the dashboard: on by default except in production, where it has
//                                   to be set to true on purpose.
//   MAINTENANCE_SCHEDULER           off: no scheduled backups or clean-ups on this server.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackupDestination, CleanupCategory, CleanupTaskId, CleanupTaskSettings } from '@shopsphere/shared';
import { isCloudinaryConfigured } from './cloudinary.ts';
import { uploadConfig } from './uploadConfig.ts';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const int = (value: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** The collections of maintenance itself: never in a backup, never replaced by a restore. */
export const MAINTENANCE_COLLECTIONS = ['databasebackups', 'maintenanceruns', 'backupschedules', 'maintenancestates'] as const;

/** Collections whose loss would lose money or orders: a selective backup without them is flagged. */
export const CRITICAL_COLLECTIONS = ['orders', 'users', 'products', 'coupons', 'couponusages', 'campaignpurchases', 'inventorytransactions', 'referrals', 'auditlogs'];

/** The key, or null when backups aren't encrypted. A key that isn't 32 bytes is an error, never ignored. */
export const encryptionKey = (env = process.env): Buffer | null => {
  const raw = (env.BACKUP_ENCRYPTION_KEY ?? '').trim();
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 32 bytes: 64 hex characters or base64 (openssl rand -hex 32)');
  return key;
};

export const maintenanceConfig = (env = process.env) => {
  const production = env.NODE_ENV === 'production';
  const backupDir = path.resolve(BACKEND_ROOT, env.BACKUP_DIR?.trim() || 'backups');
  const destinations: BackupDestination[] = ['local'];
  let encryption = false;
  try {
    encryption = encryptionKey(env) !== null;
  } catch {
    encryption = false;
  }
  // Cloudinary holds backups only encrypted: the file leaves this server.
  if (isCloudinaryConfigured() && encryption) destinations.push('cloudinary');
  const wanted = env.BACKUP_DESTINATION?.trim().toLowerCase() === 'cloudinary' ? 'cloudinary' : 'local';
  const restoreSetting = env.DATABASE_RESTORE_ENABLED?.trim().toLowerCase();
  return {
    production,
    environment: env.NODE_ENV || 'development',
    backupDir,
    destinations,
    defaultDestination: (destinations.includes(wanted) ? wanted : 'local') as BackupDestination,
    encryption,
    minFreeBytes: int(env.BACKUP_MIN_FREE_MB, 200, 0, 1_000_000) * 1024 * 1024,
    retryLimit: int(env.BACKUP_RETRY_LIMIT, 2, 0, 10),
    retryMinutes: int(env.BACKUP_RETRY_MINUTES, 15, 1, 720),
    preRestoreKeepDays: int(env.PRE_RESTORE_BACKUP_KEEP_DAYS, 14, 1, 365),
    restoreEnabled: restoreSetting ? restoreSetting === 'true' : !production,
    schedulerOn: env.MAINTENANCE_SCHEDULER?.trim().toLowerCase() !== 'off',
    schedulerEveryMs: int(env.MAINTENANCE_SCHEDULER_INTERVAL_SECONDS, 60, 10, 3600) * 1000,
    /** A heavy run that stops sending heartbeats for this long is considered dead. */
    lockMs: int(env.MAINTENANCE_LOCK_MINUTES, 30, 5, 720) * 60_000,
    cloudinaryFolder: env.BACKUP_CLOUDINARY_FOLDER?.trim() || 'shopsphere-backups',
  };
};

export type MaintenanceConfig = ReturnType<typeof maintenanceConfig>;

/**
 * Refuses a backup folder that browsers could reach or that holds the shop's photos. Created with owner-only
 * permissions where the system supports them.
 */
export const ensureBackupDir = (cfg: MaintenanceConfig = maintenanceConfig()) => {
  const dir = cfg.backupDir;
  const uploads = uploadConfig().localDir;
  const inside = (child: string, parent: string) => {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  const publicDirs = [uploads, path.resolve(BACKEND_ROOT, '../frontend'), path.resolve(BACKEND_ROOT, 'src')];
  if (publicDirs.some((p) => inside(dir, p) || inside(p, dir))) {
    throw new Error('BACKUP_DIR must not be inside (or contain) the uploads folder, the frontend or the source code');
  }
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true, mode: 0o700 });
  return dir;
};

// ---------- Clean-up tasks ----------

export interface CleanupTaskDefinition {
  id: CleanupTaskId;
  name: string;
  category: CleanupCategory;
  description: string;
  reportOnly: boolean;
  retention: { min: number; max: number; default: number } | null;
  frequency: 'daily' | 'weekly';
  defaults: CleanupTaskSettings;
}

export const CLEANUP_TASKS: CleanupTaskDefinition[] = [
  {
    id: 'expired_sessions',
    name: 'Expired sessions',
    category: 'authentication',
    description: 'Sign-in sessions (refresh tokens) whose expiry time has passed. MongoDB normally removes them by itself (TTL index); this catches any it missed. Active sessions are never touched.',
    reportOnly: false,
    retention: null,
    frequency: 'daily',
    defaults: { enabled: true, autoRun: true, retentionDays: null },
  },
  {
    id: 'expired_tokens',
    name: 'Expired tokens and codes',
    category: 'authentication',
    description: 'Password-reset links, email codes, two-step sign-in challenges, unfinished sign-ups and unknown sign-in markers whose expiry time has passed. Valid ones are never touched.',
    reportOnly: false,
    retention: null,
    frequency: 'daily',
    defaults: { enabled: true, autoRun: true, retentionDays: null },
  },
  {
    id: 'old_read_notifications',
    name: 'Old read notifications',
    category: 'notifications',
    description: 'In-app notifications read longer ago than the retention period. Unread notifications, and order, payment, security and data-export notices, are always kept.',
    reportOnly: false,
    retention: { min: 30, max: 3650, default: 90 },
    frequency: 'weekly',
    defaults: { enabled: true, autoRun: true, retentionDays: 90 },
  },
  {
    id: 'orphaned_wishlist_items',
    name: 'Orphaned wishlist entries',
    category: 'orphaned',
    description: 'Saved products that no longer exist, and wishlists of deleted accounts. Each product is looked up again just before anything is removed.',
    reportOnly: false,
    retention: null,
    frequency: 'weekly',
    defaults: { enabled: true, autoRun: false, retentionDays: null },
  },
  {
    id: 'orphaned_cart_items',
    name: 'Orphaned cart items',
    category: 'orphaned',
    description: 'Cart lines for products that no longer exist, and carts of deleted accounts. Orders are never touched.',
    reportOnly: false,
    retention: null,
    frequency: 'weekly',
    defaults: { enabled: true, autoRun: false, retentionDays: null },
  },
  {
    id: 'orphaned_local_uploads',
    name: 'Abandoned photo uploads',
    category: 'files',
    description: 'Photo files on this server’s disk (local storage) that no product, category, brand, store, campaign or order refers to, older than the retention period. Cloudinary photos are never touched.',
    reportOnly: false,
    retention: { min: 1, max: 365, default: 7 },
    frequency: 'daily',
    defaults: { enabled: true, autoRun: false, retentionDays: 7 },
  },
  {
    id: 'expired_promotions',
    name: 'Expired coupons (report only)',
    category: 'promotions',
    description: 'Personal coupons expired longer ago than the retention period and never used. Reported only: coupons are part of order, referral and welcome-gift history, so they are never deleted automatically.',
    reportOnly: true,
    retention: { min: 30, max: 3650, default: 180 },
    frequency: 'weekly',
    defaults: { enabled: true, autoRun: false, retentionDays: 180 },
  },
];

export const taskDefinition = (id: CleanupTaskId) => CLEANUP_TASKS.find((t) => t.id === id)!;
export const CLEANUP_TASK_IDS = CLEANUP_TASKS.map((t) => t.id) as [CleanupTaskId, ...CleanupTaskId[]];
