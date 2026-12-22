import mongoose from 'mongoose';
import { BACKUP_DESTINATIONS, BACKUP_TYPES } from './DatabaseBackup.ts';

// When backups are made by themselves (docs/DATABASE_MAINTENANCE.md). The scheduler claims a due schedule with one
// atomic update (nextRunAt moves on, lockedUntil is set), so each run happens once even with several servers, and a
// restart never skips or repeats one: nextRunAt is in the database, not in memory.

export const BACKUP_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;

const backupScheduleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 80 },
    enabled: { type: Boolean, default: true },
    frequency: { type: String, enum: BACKUP_FREQUENCIES, required: true },
    time: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    timezone: { type: String, required: true, default: 'Asia/Dhaka' },
    dayOfWeek: { type: Number, min: 0, max: 6, default: null },
    dayOfMonth: { type: Number, min: 1, max: 28, default: null },
    type: { type: String, enum: BACKUP_TYPES, required: true, default: 'full' },
    collections: { type: [String], default: [] },
    destination: { type: String, enum: BACKUP_DESTINATIONS, required: true, default: 'local' },
    keepLast: { type: Number, required: true, min: 1, max: 365 },
    nextRunAt: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastStatus: { type: String, enum: ['completed', 'failed', null], default: null },
    lastError: { type: String, default: null, maxlength: 500 },
    // Temporary failures are tried again (at most BACKUP_RETRY_LIMIT times) before the next regular run.
    retries: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

backupScheduleSchema.index({ enabled: 1, nextRunAt: 1 });

export default mongoose.model('BackupSchedule', backupScheduleSchema);
