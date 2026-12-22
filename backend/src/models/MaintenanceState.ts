import mongoose from 'mongoose';

// Shared state of database maintenance, one document per key (docs/DATABASE_MAINTENANCE.md):
//   "lock"      the one heavy operation going on (backup, restore, clean-up, retention), with an expiry, so a
//               second one, also from another server, is refused; a crashed server's lock runs out by itself.
//   "mode"      maintenance mode: on while a restore replaces collections; every server then refuses changes.
//   "settings"  the clean-up tasks' settings (enabled, autoRun, retentionDays) and when each last ran by itself.
// Never backed up or replaced by a restore.

const maintenanceStateSchema = new mongoose.Schema(
  {
    _id: { type: String, enum: ['lock', 'mode', 'settings'] },
    owner: { type: String, default: null },
    runId: { type: String, default: null },
    kind: { type: String, default: null },
    name: { type: String, default: null },
    expiresAt: { type: Date, default: null },
    on: { type: Boolean, default: false },
    reason: { type: String, default: null },
    tasks: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    autoRuns: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, minimize: false },
);

export default mongoose.model('MaintenanceState', maintenanceStateSchema, 'maintenancestates');
