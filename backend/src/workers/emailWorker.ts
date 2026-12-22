// The email worker: sends the queued emails in a process of its own (docs/EMAIL.md).
//
//   npm run email:worker
//
// Use it with EMAIL_WORKER=separate on the API server, which then only queues emails. Without that
// setting the API server sends them itself and this worker isn't needed. Running both, or several
// workers, is safe: each email is claimed in one atomic step, so only one of them sends it.
//
// Ctrl+C or SIGTERM: the email being sent is finished, the rest stay queued for the next start.
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { isMailConfigured, verifyMailer } from '../config/mailer.ts';
import { startEmailWorker } from '../services/emailService.ts';
import { assertDataEncryptionReady } from '../services/dataEncryption.ts';

// Accounts and orders it reads have encrypted fields (docs/DATA_ENCRYPTION_MIGRATION.md).
try {
  assertDataEncryptionReady();
} catch (err) {
  console.error(`Email worker: ${(err as Error).message}`);
  process.exit(1);
}

try {
  await connectDB();
} catch (err) {
  console.error(`Email worker: no database (${(err as Error).message}). Check MONGODB_URI in backend/.env.`);
  process.exit(1);
}

await verifyMailer();
if (!isMailConfigured()) console.warn('Email worker: emails stay queued until EMAIL_HOST, EMAIL_USER and EMAIL_PASS are set.');

// Only sends. Finding events that were never turned into emails stays with the API server.
const everyMs = Math.max(1000, Number(process.env.EMAIL_WORKER_POLL_MS) || 5000);
const stop = startEmailWorker(undefined, { everyMs });
console.log(`Email worker running: looks for due emails every ${everyMs / 1000} s and retries failed ones. Ctrl+C stops it.`);

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: finishing the email being sent…`);
  setTimeout(() => process.exit(1), 30_000).unref();
  await stop();
  await mongoose.disconnect();
  console.log('Email worker stopped.');
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
