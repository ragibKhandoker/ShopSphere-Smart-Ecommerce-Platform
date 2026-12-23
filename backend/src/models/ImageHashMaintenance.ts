import mongoose from 'mongoose';

// The state of the admin's photo-hash reprocessing (docs/COPIED_PHOTOS.md): a single document (key "main"). The photos
// themselves are queued as pending ImageHash records; this only says a run is going on, what it covers and since when.

const imageHashMaintenanceSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'main' },
    status: { type: String, enum: ['idle', 'running'], default: 'idle' },
    scope: { type: String, enum: ['missing', 'outdated', 'failed', 'all', null], default: null },
    queued: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { versionKey: false },
);

export default mongoose.model('ImageHashMaintenance', imageHashMaintenanceSchema);
