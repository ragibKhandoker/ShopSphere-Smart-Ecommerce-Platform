// Encrypts the personal data stored before field encryption existed (docs/DATA_ENCRYPTION_MIGRATION.md).
//
//   npm run migration:encrypt:dry-run                 counts what would be encrypted; writes nothing at all
//   npm run migration:encrypt                         asks for confirmation, then encrypts
//   npm run migration:encrypt -- --yes                no question (for scripts); --production too in production
//   npm run migration:encrypt -- --rotate --yes       also re-encrypts values made with an older key
//   npm run migration:encrypt -- --generate-key       prints a new random DATA_ENCRYPTION_KEY (no database)
//
// Options: --batch-size <1-1000> (default 200), --collections users,orders,pendingregistrations, --no-report-file.
// Safe to run again and to stop (Ctrl+C finishes the current batch): it never encrypts a value twice.
//
// Exit codes: 0 done · 1 couldn't start or stopped by an error · 2 finished, but some documents failed or changed
// meanwhile (see the report; run it again) · 130 interrupted.
//
// Never prints values, keys, tags or the connection string.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import mongoose from 'mongoose';
import { DataEncryptionConfigError, ENCRYPTED_COLLECTIONS, ENCRYPTED_FIELDS, type EncryptedCollectionName } from '../config/dataEncryption.ts';
import connectDB from '../config/db.js';
import { assertDataEncryptionReady, DataEncryptionError } from '../services/dataEncryption.ts';
import type { MigrationReport } from '../services/encryptionMigration.ts';

// Neither indexes nor collections are created by this script: a dry run must change nothing.
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};

const EXIT = { ok: 0, error: 1, partial: 2, interrupted: 130 } as const;
const REPORT_DIR = path.resolve(import.meta.dirname, '../../migration-reports');

const USAGE = `Usage:
  npm run migration:encrypt:dry-run                 Count what would be encrypted (writes nothing)
  npm run migration:encrypt [-- --yes]              Encrypt existing personal data
  npm run migration:encrypt -- --rotate --yes       Also re-encrypt values made with an older key
  npm run migration:encrypt -- --generate-key       Print a new random DATA_ENCRYPTION_KEY
Options: --batch-size <1-1000>  --collections ${ENCRYPTED_COLLECTIONS.join(',')}  --production  --no-report-file`;

class UsageError extends Error {}

/** Error text without connection strings, keys or paths. */
const safe = (err: unknown) =>
  (err instanceof Error ? err.message : String(err))
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://[hidden]')
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '[path]')
    .slice(0, 500);

const line = (char = '─') => console.log(char.repeat(64));

const printBackupWarning = () => {
  line('═');
  console.log(' ⚠️  BACK UP THE DATABASE FIRST');
  line('═');
  console.log(' This encrypts personal data in place. It is safe to repeat, but the only way back to');
  console.log(' the plain values is DATA_ENCRYPTION_KEY or a backup made before the migration.');
  console.log('');
  console.log('   mongodump --uri "<MONGODB_URI>" --archive=shopsphere-before-encryption.gz --gzip');
  console.log('   (or: npm run db:maintenance -- backup create --name "Before encryption")');
  console.log('');
  console.log(' Keep DATA_ENCRYPTION_KEY somewhere safe outside this server: without it the encrypted');
  console.log(' data can never be read again. See docs/DATA_ENCRYPTION_MIGRATION.md.');
  line('═');
};

const confirm = async () => {
  if (flag('yes')) return;
  if (!process.stdin.isTTY) throw new UsageError('The migration changes the database. Run it again with --yes to go ahead.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(' Have you made a backup? Type ENCRYPT to start the migration: ');
    if (answer.trim() !== 'ENCRYPT') throw new UsageError('Not started: nothing was changed.');
  } finally {
    rl.close();
  }
};

const parseCollections = (): EncryptedCollectionName[] | undefined => {
  const value = option('collections');
  if (!value) return undefined;
  const names = value.split(',').map((s) => s.trim()).filter(Boolean);
  for (const n of names) if (!(n in ENCRYPTED_FIELDS)) throw new UsageError(`Unknown collection "${n}". Choose from: ${ENCRYPTED_COLLECTIONS.join(', ')}`);
  return names as EncryptedCollectionName[];
};

const parseBatchSize = () => {
  const value = option('batch-size');
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new UsageError('--batch-size must be a whole number from 1 to 1000.');
  return n;
};

const printReport = (report: MigrationReport) => {
  const dry = report.mode === 'dry-run';
  line();
  console.log(` ${dry ? 'DRY RUN: nothing was changed' : 'MIGRATION REPORT'}${report.rotate ? ' (with key rotation)' : ''}`);
  line();
  console.log(` Status:        ${report.status}`);
  console.log(` Key id:        ${report.keyId}`);
  console.log(` Started:       ${report.startedAt}`);
  console.log(` Finished:      ${report.finishedAt}`);
  console.log(` Duration:      ${(report.durationMs / 1000).toFixed(1)} s`);
  if (report.runId) console.log(` Run id:        ${report.runId} (collection encryptionmigrationruns)`);
  for (const c of report.collections) {
    line();
    console.log(` ${c.collection}`);
    console.log(`   Documents inspected:             ${c.inspected}`);
    console.log(`   Requiring encryption:            ${c.requiringEncryption}`);
    if (!dry) console.log(`   Encrypted / updated (verified):  ${c.encrypted}`);
    console.log(`   Already encrypted:               ${c.alreadyEncrypted}`);
    console.log(`   Skipped (nothing personal):      ${c.skipped}`);
    console.log(`   Failed:                          ${c.failed}`);
    if (!dry) console.log(`   Changed meanwhile (next run):    ${c.conflicts}`);
    console.log(`   Fields ${dry ? 'to encrypt' : 'encrypted'}:${dry ? '               ' : '                '}${c.fieldsEncrypted}`);
    for (const [p, n] of Object.entries(c.fields)) console.log(`     ${p.padEnd(30)} ${n}`);
    if (report.rotate) console.log(`   Fields re-encrypted (rotation):  ${c.fieldsRotated}`);
    if (c.lookupsUpdated) console.log(`   Lookup hashes ${dry ? 'to update' : 'updated'}:          ${c.lookupsUpdated}`);
    for (const e of c.errors.slice(0, 10)) console.log(`   ! ${e.id}${e.path ? ` ${e.path}` : ''}: ${e.code}`);
    if (c.errors.length + c.moreErrors > 10) console.log(`   ! … ${c.errors.length + c.moreErrors - 10} more in the report file`);
  }
  line();
  const t = report.totals;
  console.log(` Total: ${t.inspected} inspected · ${t.requiringEncryption} requiring encryption · ${t.fieldsEncrypted} fields ${dry ? 'to encrypt' : 'encrypted'} · ${t.failed} failed${dry ? '' : ` · ${t.conflicts} changed meanwhile`}`);
  line();
};

const writeReportFile = (report: MigrationReport) => {
  if (flag('no-report-file')) return null;
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const file = path.join(REPORT_DIR, `data-encryption-${report.mode}-${report.startedAt.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  return path.relative(process.cwd(), file);
};

const main = async (): Promise<number> => {
  if (flag('help') || flag('h')) {
    console.log(USAGE);
    return EXIT.ok;
  }
  if (flag('generate-key')) {
    console.log('A new random key (32 bytes, base64). Put it in backend/.env and in your host’s secret settings:\n');
    console.log(`DATA_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\n`);
    console.log('Keep a copy somewhere safe (a password manager): data encrypted with it can only be read with it.');
    console.log('Every server that uses the same database needs the same key. Never commit it.');
    return EXIT.ok;
  }

  const dryRun = flag('dry-run');
  const rotate = flag('rotate');
  const collections = parseCollections();
  const batchSize = parseBatchSize();

  // The key first: no point connecting without it. Only its id is shown.
  const { keyId, previousKeys } = assertDataEncryptionReady();
  console.log(`\n Data encryption migration · ${dryRun ? 'DRY RUN (read-only)' : 'MIGRATION'} · key id ${keyId}${previousKeys ? ` · ${previousKeys} previous key(s)` : ''}`);

  if (!dryRun) {
    if (process.env.NODE_ENV === 'production' && !flag('production')) {
      throw new UsageError('This is the PRODUCTION environment. Add --production once a backup is made and you are sure.');
    }
    printBackupWarning();
    await confirm();
  }

  try {
    await connectDB();
  } catch (err) {
    console.error(` ❌ Couldn't connect to MongoDB: ${safe(err)}`);
    console.error('    Check MONGODB_URI in backend/.env and that this IP is allowed (MongoDB Atlas > Network Access).');
    return EXIT.error;
  }
  console.log(` Connected to database "${mongoose.connection.name}".`);

  // Imported after the settings above, so the models it loads create no indexes.
  const { runEncryptionMigration } = await import('../services/encryptionMigration.ts');

  let stopRequested = false;
  process.on('SIGINT', () => {
    if (stopRequested) {
      console.error('\n Stopped at once. Nothing is half-written: run the migration again to continue.');
      process.exit(EXIT.interrupted);
    }
    stopRequested = true;
    console.log('\n Stopping after the current batch… (Ctrl+C again to stop at once)');
  });

  let lastShown = 0;
  try {
    const report = await runEncryptionMigration({
      dryRun,
      rotate,
      batchSize,
      collections,
      shouldStop: () => stopRequested,
      onProgress: (collection, inspected) => {
        if (Date.now() - lastShown < 2000) return;
        lastShown = Date.now();
        console.log(`   … ${collection}: ${inspected} documents`);
      },
    });
    printReport(report);
    const file = writeReportFile(report);
    if (file) console.log(` Report saved: ${file}`);
    if (report.status === 'interrupted') {
      console.log(' Interrupted: run the same command again to continue where it stopped.');
      return EXIT.interrupted;
    }
    if (report.status === 'completed_with_errors') {
      console.log(' Some documents were not migrated (see above). Fix the failed ones, then run it again: done ones are skipped.');
      return EXIT.partial;
    }
    if (dryRun && report.totals.requiringEncryption) console.log(' To encrypt them: npm run migration:encrypt');
    return EXIT.ok;
  } catch (err) {
    const report = (err as { report?: MigrationReport }).report;
    if (report) {
      printReport(report);
      const file = writeReportFile(report);
      if (file) console.log(` Report saved: ${file}`);
    }
    throw err;
  }
};

process.on('unhandledRejection', (err) => {
  console.error(` ❌ Unexpected error: ${safe(err)}`);
  process.exit(EXIT.error);
});

let code: number = EXIT.error;
try {
  code = await main();
} catch (err) {
  if (err instanceof UsageError) console.error(`\n ${err.message}\n`);
  else if (err instanceof DataEncryptionConfigError || (err instanceof DataEncryptionError && err.code === 'NOT_CONFIGURED')) {
    console.error(`\n ❌ ${err.message}\n`);
  } else {
    console.error(`\n ❌ The migration stopped: ${safe(err)}`);
    console.error('    Nothing is half-written: every document is either migrated or untouched. Fix the cause, then run it again.\n');
  }
  code = EXIT.error;
} finally {
  await mongoose.disconnect().catch(() => {});
}
process.exit(code);
