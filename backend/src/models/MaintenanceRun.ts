import mongoose from 'mongoose';

// The history of every database maintenance operation (docs/DATABASE_MAINTENANCE.md): previews, clean-ups,
// backups, verifications, restores, retention, downloads, deletions and changes of settings and schedules.
// Never removed automatically (no TTL, no clean-up task touches it), never backed up or replaced by a restore.

export const RUN_KINDS = [
  'cleanup_preview',
  'cleanup',
  'backup',
  'verify',
  'restore',
  'retention_preview',
  'retention',
  'download',
  'delete',
  'settings',
  'schedule',
] as const;
export const RUN_STATUSES = ['running', 'completed', 'partial', 'failed'] as const;
export const RUN_TRIGGERS = ['manual', 'scheduled', 'cli', 'system'] as const;

const maintenanceRunSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: RUN_KINDS, required: true, immutable: true },
    name: { type: String, required: true, maxlength: 160 },
    taskId: { type: String, default: null },
    backupId: { type: String, default: null },
    trigger: { type: String, enum: RUN_TRIGGERS, required: true },
    initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: RUN_STATUSES, required: true, default: 'running' },
    startedAt: { type: Date, required: true, default: Date.now },
    completedAt: { type: Date, default: null },
    durationMs: { type: Number, default: null },
    summary: { type: String, default: '', maxlength: 300 },
    progress: { type: new mongoose.Schema({ done: Number, total: Number, step: String }, { _id: false }), default: null },
    errorSummary: { type: String, default: null, maxlength: 1000 },
    // A clean-up report or a retention report (shapes in @shopsphere/shared). Counts, ids and file names only.
    report: { type: mongoose.Schema.Types.Mixed, default: null },
    retention: { type: mongoose.Schema.Types.Mixed, default: null },
    // The server doing it: a run whose server stopped is marked failed at the next start.
    heartbeatAt: { type: Date, default: Date.now },
  },
  { timestamps: true, minimize: false },
);

maintenanceRunSchema.index({ startedAt: -1 });
maintenanceRunSchema.index({ kind: 1, startedAt: -1 });
maintenanceRunSchema.index({ taskId: 1, kind: 1, startedAt: -1 });
maintenanceRunSchema.index({ status: 1, startedAt: -1 });

export default mongoose.model('MaintenanceRun', maintenanceRunSchema);
