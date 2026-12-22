import mongoose from 'mongoose';

// One run of the data encryption migration (npm run migration:encrypt, docs/DATA_ENCRYPTION_MIGRATION.md): who
// ran what, when, with which key id, and the report. Dry runs write nothing, so they aren't recorded here.
//
// Also the lock: only one run can be "running" at a time (unique partial index). A run whose process died stops
// counting after STALE_MS without a heartbeat, and is marked interrupted by the next run.
//
// Never holds a value, a key or a tag: only counts, field paths, document ids and error codes.
export const MIGRATION_RUN_STATUSES = ['running', 'completed', 'completed_with_errors', 'failed', 'interrupted'] as const;
export type MigrationRunStatus = (typeof MIGRATION_RUN_STATUSES)[number];

const encryptionMigrationRunSchema = new mongoose.Schema(
  {
    status: { type: String, enum: MIGRATION_RUN_STATUSES, required: true },
    // "encrypt", or "rotate" when values under older keys were re-encrypted as well.
    mode: { type: String, enum: ['encrypt', 'rotate'], required: true },
    keyId: { type: String, required: true },
    collections: { type: [String], default: [] },
    batchSize: { type: Number, required: true },
    // The machine user and host that ran it, for the audit trail.
    ranBy: { type: String, default: '' },
    startedAt: { type: Date, required: true },
    heartbeatAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: null },
    // The report (services/encryptionMigration.ts, MigrationReport): totals and per collection.
    report: { type: mongoose.Schema.Types.Mixed, default: null },
    errorSummary: { type: String, default: null },
  },
  { timestamps: true },
);

encryptionMigrationRunSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'running' }, name: 'one_running_migration' });
encryptionMigrationRunSchema.index({ startedAt: -1 });

export default mongoose.model('EncryptionMigrationRun', encryptionMigrationRunSchema);
