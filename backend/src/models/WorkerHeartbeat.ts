import mongoose from 'mongoose';

// The moderation workers' health (docs/AI_MODERATION_QUEUE.md): each worker (the separate `npm run
// worker:moderation` process, or the API server's own) writes a heartbeat every 30 seconds. One document per worker
// process; old ones are removed after a day.

const workerHeartbeatSchema = new mongoose.Schema(
  {
    // e.g. "moderation:my-host:1234"
    name: { type: String, required: true },
    kind: { type: String, enum: ['moderation'], default: 'moderation' },
    host: { type: String, default: '' },
    pid: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    beatAt: { type: Date, default: Date.now },
    processed: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
  },
  { versionKey: false },
);

workerHeartbeatSchema.index({ name: 1 }, { unique: true });
workerHeartbeatSchema.index({ beatAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.model('WorkerHeartbeat', workerHeartbeatSchema);
