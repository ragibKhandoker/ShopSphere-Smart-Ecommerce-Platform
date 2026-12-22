import mongoose from 'mongoose';

// One database backup (docs/DATABASE_MAINTENANCE.md). The record is the only way to reach the file: requests name a
// backup by `backupId` (checked against BACKUP_ID_RE), never by a path, and `storageKey` never leaves the server.
//
//   pending → running → completed            (written, then verified: `verified` true)
//                     → verification_failed  (written, but a check failed: never restorable)
//                     → failed               (nothing usable; a partial file is removed)
//   completed / restored → restoring → restored (or back to its previous status if the restore failed)
//   any finished one → deleted                  (file removed; the record stays as history)
//
// Kept in its own collection, which backups leave out and restores never touch: restoring an older backup
// never makes the newer backups (or this history) disappear.

export const BACKUP_ID_RE = /^bk_\d{8}_\d{6}_[a-z0-9]{6}$/;
export const BACKUP_TYPES = ['full', 'selective'] as const;
export const BACKUP_TRIGGERS = ['manual', 'scheduled', 'pre_restore', 'cli', 'imported'] as const;
export const BACKUP_STATUSES = ['pending', 'running', 'completed', 'verification_failed', 'failed', 'restoring', 'restored', 'deleted'] as const;
export const BACKUP_DESTINATIONS = ['local', 'cloudinary'] as const;

const checkSchema = new mongoose.Schema({ name: String, ok: Boolean, detail: String }, { _id: false });

const databaseBackupSchema = new mongoose.Schema(
  {
    backupId: { type: String, required: true, unique: true, match: BACKUP_ID_RE, immutable: true },
    name: { type: String, required: true, maxlength: 120 },
    type: { type: String, enum: BACKUP_TYPES, required: true, immutable: true },
    trigger: { type: String, enum: BACKUP_TRIGGERS, required: true, immutable: true },
    status: { type: String, enum: BACKUP_STATUSES, required: true, default: 'pending' },
    // The status before a restore started, to go back to if it fails.
    statusBeforeRestore: { type: String, enum: BACKUP_STATUSES, default: null },
    verified: { type: Boolean, default: false },
    verification: {
      type: new mongoose.Schema({ ok: Boolean, checkedAt: Date, checks: [checkSchema] }, { _id: false }),
      default: null,
    },
    destination: { type: String, enum: BACKUP_DESTINATIONS, required: true, immutable: true },
    // File name (local) or public id (Cloudinary). Internal: never sent to the browser.
    storageKey: { type: String, default: null, select: false },
    encrypted: { type: Boolean, default: false },
    protected: { type: Boolean, default: false },
    sizeBytes: { type: Number, default: null },
    sha256: { type: String, default: null },
    documents: { type: Number, default: null },
    collections: { type: [new mongoose.Schema({ name: String, documents: Number, indexes: Number }, { _id: false })], default: [] },
    selected: { type: [String], default: [] },
    consistency: { type: String, enum: ['snapshot', 'best-effort', null], default: null },
    appVersion: { type: String, default: '' },
    mongoVersion: { type: String, default: null },
    schedule: { type: mongoose.Schema.Types.ObjectId, ref: 'BackupSchedule', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    lastRestoredAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    error: { type: String, default: null, maxlength: 500 },
    progress: {
      type: new mongoose.Schema({ done: Number, total: Number, step: String }, { _id: false }),
      default: null,
    },
  },
  { timestamps: true },
);

databaseBackupSchema.index({ createdAt: -1 });
databaseBackupSchema.index({ status: 1, createdAt: -1 });
databaseBackupSchema.index({ schedule: 1, createdAt: -1 });

export default mongoose.model('DatabaseBackup', databaseBackupSchema);
