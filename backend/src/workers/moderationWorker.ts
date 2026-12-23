// The moderation worker: checks queued listings (AI product review, moderation provider, copied photos) in a process
// of its own (docs/AI_MODERATION_QUEUE.md).
//
//   npm run worker:moderation
//
// Use it with LISTING_MODERATION_WORKER=off on the API server, which then only queues checks. Without that setting
// the API server checks listings itself and this worker isn't needed. Running both, or several workers, is safe:
// each listing is claimed in one atomic step (MongoDB, no Redis), so only one of them checks it.
//
// Health: every MODERATION_MONITOR_MS the worker writes a heartbeat (shown in the AI Product Moderation Center) and
// logs its numbers; it also alerts admins of a backlog, a stuck queue or a failing AI provider.
// Ctrl+C or SIGTERM: the check in progress is finished; unfinished ones are taken up again after their lock expires.
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { aiModerationConfig } from '../config/aiModeration.ts';
import { listingModerationConfig } from '../config/listingModeration.ts';
import ModerationJob from '../models/ModerationJob.ts';
import { assertDataEncryptionReady } from '../services/dataEncryption.ts';
import { workerName } from '../services/listingModeration/moderationOrchestrator.service.ts';
import { startModerationWorker } from '../services/listingModeration/worker.ts';

// Seller accounts it reads have encrypted fields (docs/DATA_ENCRYPTION_MIGRATION.md).
try {
  assertDataEncryptionReady();
} catch (err) {
  console.error(`Moderation worker: ${(err as Error).message}`);
  process.exit(1);
}

try {
  await connectDB();
} catch (err) {
  console.error(`Moderation worker: no database (${(err as Error).message}). Check MONGODB_URI in backend/.env.`);
  process.exit(1);
}

const ai = aiModerationConfig();
if (!listingModerationConfig().enabled) console.warn('Moderation worker: LISTING_MODERATION_ENABLED=false, so no listings will be queued.');
console.log(
  ai.enabled
    ? `Moderation worker: AI review with ${ai.provider} (${ai.model}, effort ${ai.effort}).`
    : 'Moderation worker: no AI review (set MODERATION_AI_PROVIDER=anthropic to turn it on): rules, photos and the moderation provider only.',
);

const stop = startModerationWorker({ force: true });
console.log(`Moderation worker ${workerName()} running: looks for queued checks every ${listingModerationConfig().pollMs / 1000} s. Ctrl+C stops it.`);

// Metrics in the log, as often as the heartbeat.
const metrics = setInterval(async () => {
  try {
    const counts = await ModerationJob.aggregate<{ _id: string; n: number }>([{ $match: { active: true } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
    const of = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    console.log(`[moderation-worker] queued ${of.QUEUED ?? 0} · processing ${of.PROCESSING ?? 0} · retrying ${of.RETRYING ?? 0}`);
  } catch (err) {
    console.error('[moderation-worker] metrics:', (err as Error).message);
  }
}, ai.monitorMs);
metrics.unref();

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: finishing the check in progress…`);
  // Long enough for an AI review in progress to finish; past that its lock lets another worker take it up.
  setTimeout(() => process.exit(1), Math.max(30_000, ai.timeoutMs + 15_000)).unref();
  clearInterval(metrics);
  await stop();
  await mongoose.disconnect();
  console.log('Moderation worker stopped.');
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
