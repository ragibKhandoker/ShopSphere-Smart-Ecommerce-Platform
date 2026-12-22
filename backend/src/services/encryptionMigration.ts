// Encrypts personal data that was stored before field encryption existed (docs/DATA_ENCRYPTION_MIGRATION.md).
// Run from the command line: npm run migration:encrypt:dry-run, then npm run migration:encrypt.
//
// How it stays safe:
//   - It reads the raw collections in batches by _id (never the whole collection) and only the fields it needs.
//   - A value is encrypted only when it is plain text. Values already in the encrypted format are decrypted to
//     check them and left alone (unless --rotate and an older key made them), so running it again changes nothing.
//     A value that starts like an encrypted one but doesn't decrypt is reported and never touched.
//   - Each new encrypted value is decrypted again before it is written: a value that doesn't round-trip is never
//     stored.
//   - Every update names the exact value it replaces ({ _id, 'addresses.2.phone': <what was read> }), so a field
//     the application changed meanwhile, or an address list that changed shape, is not overwritten: the document
//     is reported as changed and the next run picks it up.
//   - Every write is read back and compared with what was meant to be written.
//   - Nothing is deleted. Unrelated fields aren't read or written.
//   - The report holds counts, field paths, document ids and error codes: never values, keys or tags.
import os from 'node:os';
import mongoose from 'mongoose';
import { ENCRYPTED_COLLECTIONS, ENCRYPTED_FIELDS, type EncryptedCollection, type EncryptedCollectionName } from '../config/dataEncryption.ts';
import EncryptionMigrationRun, { type MigrationRunStatus } from '../models/EncryptionMigrationRun.ts';
// The models of the encrypted collections, so their collection names are known (nothing is read through them).
import '../models/Order.ts';
import '../models/PendingRegistration.ts';
import '../models/User.js';
import { forEachLeaf, valueAt } from '../utils/dottedPaths.ts';
import { assertDataEncryptionReady, DataEncryptionError, decryptValue, encryptValue, keyIdOf, looksEncrypted, lookupHash } from './dataEncryption.ts';
import { safeError } from './maintenance/state.ts';

export const DEFAULT_BATCH_SIZE = 200;
export const MAX_BATCH_SIZE = 1000;
/** Errors listed per collection in the report; the rest are only counted. */
const MAX_LISTED_ERRORS = 100;
/** A "running" run without a heartbeat for this long belongs to a process that died. */
export const STALE_RUN_MS = 10 * 60 * 1000;

type RawDoc = Record<string, unknown> & { _id: unknown };

export interface MigrationError {
  id: string;
  path?: string;
  code: string;
}

export interface CollectionReport {
  collection: EncryptedCollectionName;
  /** Documents read. */
  inspected: number;
  /** Documents with at least one plain-text value to encrypt. */
  requiringEncryption: number;
  /** Documents written and verified (encryption, rotation or a lookup hash). In a dry run: 0. */
  encrypted: number;
  /** Documents whose personal values were all encrypted already. */
  alreadyEncrypted: number;
  /** Documents without any personal value to encrypt (empty or missing fields). */
  skipped: number;
  /** Documents with a damaged or undecryptable value, or a failed write: left as they were. */
  failed: number;
  /** Documents the application changed while they were being migrated: left for the next run. */
  conflicts: number;
  /** Values encrypted (in a dry run: values that would be). */
  fieldsEncrypted: number;
  /** Values re-encrypted with the current key (--rotate). */
  fieldsRotated: number;
  /** Lookup hashes written or removed. */
  lookupsUpdated: number;
  /** Values encrypted (or to encrypt) per field path. */
  fields: Record<string, number>;
  errors: MigrationError[];
  /** Errors beyond the ones listed. */
  moreErrors: number;
}

export type MigrationStatus = Exclude<MigrationRunStatus, 'running'>;

export interface MigrationReport {
  mode: 'dry-run' | 'migrate';
  rotate: boolean;
  status: MigrationStatus;
  keyId: string;
  batchSize: number;
  runId: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  collections: CollectionReport[];
  totals: Omit<CollectionReport, 'collection' | 'errors' | 'moreErrors'> & { errors: number };
}

export interface MigrationOptions {
  /** Count only: nothing is written, not even the run record. */
  dryRun: boolean;
  /** Also re-encrypt values encrypted with an older key (DATA_ENCRYPTION_PREVIOUS_KEYS). */
  rotate?: boolean;
  batchSize?: number;
  collections?: readonly EncryptedCollectionName[];
  /** Checked between batches: true stops after the current batch (the run is "interrupted"). */
  shouldStop?: () => boolean;
  onProgress?: (collection: EncryptedCollectionName, inspected: number) => void;
}

export class MigrationLockedError extends Error {
  constructor() {
    super('Another encryption migration is running. Wait for it to finish (or, if its process died, for 10 minutes).');
    this.name = 'MigrationLockedError';
  }
}

const emptyReport = (collection: EncryptedCollectionName): CollectionReport => ({
  collection,
  inspected: 0,
  requiringEncryption: 0,
  encrypted: 0,
  alreadyEncrypted: 0,
  skipped: 0,
  failed: 0,
  conflicts: 0,
  fieldsEncrypted: 0,
  fieldsRotated: 0,
  lookupsUpdated: 0,
  fields: {},
  errors: [],
  moreErrors: 0,
});

const addError = (report: CollectionReport, error: MigrationError) => {
  if (report.errors.length < MAX_LISTED_ERRORS) report.errors.push(error);
  else report.moreErrors++;
};

const codeOf = (err: unknown) => (err instanceof DataEncryptionError ? err.code : 'ENCRYPT_FAILED');

/** Encrypts and checks that the result decrypts to the same text; never returns a value that doesn't. */
const encryptChecked = (plain: string) => {
  const token = encryptValue(plain);
  if (decryptValue(token) !== plain) throw new DataEncryptionError('ENCRYPT_FAILED', 'An encrypted value did not decrypt to the original');
  return token;
};

// ---------- One document ----------

interface DocPlan {
  id: unknown;
  /** Concrete path → new value. */
  set: Record<string, string>;
  unset: string[];
  /** Concrete path → the value that must still be there for the write to happen. */
  guard: Record<string, unknown>;
  /** Schema paths of values encrypted from plain text (one entry per value). */
  encryptedPaths: string[];
  rotatedPaths: string[];
  lookups: number;
  plainCount: number;
  sensitiveCount: number;
  errors: { path?: string; code: string }[];
}

/** Works out what one raw document needs. Reads only; never throws for a bad value (it is reported). */
export const planDocument = (spec: EncryptedCollection, doc: RawDoc, { rotate = false, currentKey }: { rotate?: boolean; currentKey: string }): DocPlan => {
  const plan: DocPlan = { id: doc._id, set: {}, unset: [], guard: {}, encryptedPaths: [], rotatedPaths: [], lookups: 0, plainCount: 0, sensitiveCount: 0, errors: [] };
  const plainByPath: Record<string, string> = {};

  for (const path of spec.paths) {
    forEachLeaf(doc, path.split('.'), (holder, key, concrete) => {
      const original = holder[key];
      if (original === null) return;
      // A number where text belongs (older data): Mongoose reads it as text, so it is encrypted as text.
      const value = typeof original === 'number' && Number.isFinite(original) ? String(original) : original;
      if (typeof value !== 'string') {
        plan.errors.push({ path: concrete, code: 'UNEXPECTED_TYPE' });
        return;
      }
      if (value === '' || spec.plainValues?.includes(value)) return;
      plan.sensitiveCount++;

      if (looksEncrypted(value)) {
        let plain: string;
        try {
          plain = decryptValue(value);
        } catch (err) {
          plan.errors.push({ path: concrete, code: codeOf(err) });
          return;
        }
        plainByPath[concrete] = plain;
        if (rotate && keyIdOf(value) !== currentKey) {
          try {
            plan.set[concrete] = encryptChecked(plain);
            plan.guard[concrete] = original;
            plan.rotatedPaths.push(path);
          } catch (err) {
            plan.errors.push({ path: concrete, code: codeOf(err) });
          }
        }
        return;
      }

      plan.plainCount++;
      plainByPath[concrete] = value;
      try {
        plan.set[concrete] = encryptChecked(value);
        plan.guard[concrete] = original;
        plan.encryptedPaths.push(path);
      } catch (err) {
        plan.errors.push({ path: concrete, code: codeOf(err) });
      }
    });
  }

  for (const lookup of spec.lookups ?? []) {
    if (plan.errors.some((e) => e.path === lookup.source)) continue;
    const plain = plainByPath[lookup.source];
    const normalized = plain ? lookup.normalize(plain) : null;
    const expected = normalized ? lookupHash(normalized) : undefined;
    const current = doc[lookup.field];
    if (expected === current || (expected === undefined && current == null)) continue;
    if (expected) plan.set[lookup.field] = expected;
    else plan.unset.push(lookup.field);
    // Only while the number is still the one the hash was made from.
    if (!(lookup.source in plan.guard)) plan.guard[lookup.source] = doc[lookup.source] === undefined ? { $exists: false } : doc[lookup.source];
    plan.lookups++;
  }
  return plan;
};

const hasWrite = (plan: DocPlan) => Object.keys(plan.set).length > 0 || plan.unset.length > 0;

const countPlanned = (report: CollectionReport, plan: DocPlan) => {
  report.fieldsEncrypted += plan.encryptedPaths.length;
  report.fieldsRotated += plan.rotatedPaths.length;
  report.lookupsUpdated += plan.lookups;
  for (const path of plan.encryptedPaths) report.fields[path] = (report.fields[path] ?? 0) + 1;
};

// ---------- One batch ----------

const writeErrorsOf = (err: unknown): Map<number, string> | null => {
  if (!(err instanceof mongoose.mongo.MongoBulkWriteError)) return null;
  const list = Array.isArray(err.writeErrors) ? err.writeErrors : err.writeErrors ? [err.writeErrors] : [];
  return new Map(list.map((e) => [e.index, `WRITE_ERROR_${e.code}`]));
};

const writeBatch = async (collection: mongoose.mongo.Collection, projection: Record<string, 1>, plans: DocPlan[], report: CollectionReport) => {
  const ops = plans.map((p) => ({
    updateOne: {
      filter: { _id: p.id, ...p.guard },
      update: {
        ...(Object.keys(p.set).length && { $set: p.set }),
        ...(p.unset.length && { $unset: Object.fromEntries(p.unset.map((f) => [f, ''])) }),
      },
    },
  }));

  let writeErrors = new Map<number, string>();
  try {
    await collection.bulkWrite(ops as mongoose.mongo.AnyBulkWriteOperation[], { ordered: false });
  } catch (err) {
    const known = writeErrorsOf(err);
    if (!known) throw err; // not about single documents (connection lost…): the migration stops
    writeErrors = known;
  }

  // Read back: a document counts as encrypted only when the database holds exactly what was written.
  const back = await collection.find({ _id: { $in: plans.map((p) => p.id) } as never }, { projection }).toArray();
  const byId = new Map(back.map((d) => [String(d._id), d]));
  plans.forEach((plan, i) => {
    const stored = byId.get(String(plan.id));
    const ok =
      stored !== undefined &&
      Object.entries(plan.set).every(([path, value]) => valueAt(stored, path) === value) &&
      plan.unset.every((path) => valueAt(stored, path) === undefined);
    if (ok) {
      report.encrypted++;
      countPlanned(report, plan);
    } else if (writeErrors.has(i)) {
      report.failed++;
      addError(report, { id: String(plan.id), code: writeErrors.get(i)! });
    } else {
      report.conflicts++;
      addError(report, { id: String(plan.id), code: 'CHANGED_DURING_MIGRATION' });
    }
  });
};

// ---------- One collection ----------

const collectionNameOf = (name: EncryptedCollectionName) => mongoose.models[ENCRYPTED_FIELDS[name].model]?.collection.collectionName ?? name;

const migrateCollection = async (
  name: EncryptedCollectionName,
  { dryRun, rotate, batchSize, currentKey, shouldStop, onProgress, heartbeat }: Required<Pick<MigrationOptions, 'dryRun' | 'rotate' | 'batchSize'>> & {
    currentKey: string;
    shouldStop?: () => boolean;
    onProgress?: MigrationOptions['onProgress'];
    heartbeat: () => Promise<void>;
  },
): Promise<{ report: CollectionReport; stopped: boolean }> => {
  const spec: EncryptedCollection = ENCRYPTED_FIELDS[name];
  const report = emptyReport(name);
  const collection = mongoose.connection.db!.collection(collectionNameOf(name));
  // Whole top-level fields, so array elements keep their positions.
  const fields = new Set([...spec.paths.map((p) => p.split('.')[0]), ...(spec.lookups ?? []).flatMap((l) => [l.source, l.field])]);
  const projection = Object.fromEntries([...fields].map((f) => [f, 1 as const]));

  let lastId: unknown = null;
  for (;;) {
    if (shouldStop?.()) return { report, stopped: true };
    const batch = (await collection
      .find(lastId === null ? {} : { _id: { $gt: lastId } as never }, { projection })
      .sort({ _id: 1 })
      .limit(batchSize)
      .toArray()) as RawDoc[];
    if (!batch.length) return { report, stopped: false };
    lastId = batch[batch.length - 1]._id;

    const toWrite: DocPlan[] = [];
    for (const doc of batch) {
      report.inspected++;
      let plan: DocPlan;
      try {
        plan = planDocument(spec, doc, { rotate, currentKey });
      } catch (err) {
        report.failed++;
        addError(report, { id: String(doc._id), code: codeOf(err) });
        continue;
      }
      if (plan.errors.length) {
        // A document with a damaged value is left exactly as it is, so nothing is lost for a later recovery.
        report.failed++;
        for (const e of plan.errors) addError(report, { id: String(doc._id), ...e });
        continue;
      }
      if (plan.plainCount) report.requiringEncryption++;
      else if (plan.sensitiveCount) report.alreadyEncrypted++;
      else if (!hasWrite(plan)) report.skipped++;
      if (!hasWrite(plan)) continue;
      if (dryRun) countPlanned(report, plan);
      else toWrite.push(plan);
    }
    if (toWrite.length) await writeBatch(collection, projection, toWrite, report);
    onProgress?.(name, report.inspected);
    await heartbeat();
  }
};

// ---------- The run ----------

const sumReports = (reports: CollectionReport[]): MigrationReport['totals'] => {
  const totals: MigrationReport['totals'] = {
    inspected: 0,
    requiringEncryption: 0,
    encrypted: 0,
    alreadyEncrypted: 0,
    skipped: 0,
    failed: 0,
    conflicts: 0,
    fieldsEncrypted: 0,
    fieldsRotated: 0,
    lookupsUpdated: 0,
    fields: {},
    errors: 0,
  };
  for (const r of reports) {
    for (const key of ['inspected', 'requiringEncryption', 'encrypted', 'alreadyEncrypted', 'skipped', 'failed', 'conflicts', 'fieldsEncrypted', 'fieldsRotated', 'lookupsUpdated'] as const) totals[key] += r[key];
    for (const [path, n] of Object.entries(r.fields)) totals.fields[`${r.collection}.${path}`] = n;
    totals.errors += r.errors.length + r.moreErrors;
  }
  return totals;
};

/** Takes the lock and records the run. Throws MigrationLockedError while another one is running. */
const startRun = async (info: { keyId: string; rotate: boolean; collections: readonly string[]; batchSize: number }) => {
  await EncryptionMigrationRun.createIndexes();
  const now = new Date();
  await EncryptionMigrationRun.updateMany(
    { status: 'running', heartbeatAt: { $lt: new Date(now.getTime() - STALE_RUN_MS) } },
    { $set: { status: 'interrupted', finishedAt: now, errorSummary: 'The process stopped without finishing (no heartbeat).' } },
  );
  try {
    const run = await EncryptionMigrationRun.create({
      status: 'running',
      mode: info.rotate ? 'rotate' : 'encrypt',
      keyId: info.keyId,
      collections: [...info.collections],
      batchSize: info.batchSize,
      ranBy: `${os.userInfo().username}@${os.hostname()}`,
      startedAt: now,
      heartbeatAt: now,
    });
    return String(run._id);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new MigrationLockedError();
    throw err;
  }
};

/** Runs the migration (or the dry run) and returns its report. Throws on what stops it as a whole. */
export const runEncryptionMigration = async (options: MigrationOptions): Promise<MigrationReport> => {
  const { dryRun, rotate = false, shouldStop, onProgress } = options;
  const batchSize = Math.min(MAX_BATCH_SIZE, Math.max(1, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE)));
  const collections = options.collections ?? ENCRYPTED_COLLECTIONS;
  for (const c of collections) if (!(c in ENCRYPTED_FIELDS)) throw new Error(`Unknown collection "${c}". Choose from: ${ENCRYPTED_COLLECTIONS.join(', ')}`);
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) throw new Error('Not connected to MongoDB');

  // Throws DataEncryptionError (NOT_CONFIGURED) when the key is missing or invalid, before anything is read.
  const { keyId } = assertDataEncryptionReady();
  const startedAt = new Date();
  const runId = dryRun ? null : await startRun({ keyId, rotate, collections, batchSize });
  const heartbeat = async () => {
    if (runId) await EncryptionMigrationRun.updateOne({ _id: runId }, { $set: { heartbeatAt: new Date() } });
  };

  const reports: CollectionReport[] = [];
  let stopped = false;
  const finish = (status: MigrationStatus): MigrationReport => {
    const finishedAt = new Date();
    return {
      mode: dryRun ? 'dry-run' : 'migrate',
      rotate,
      status,
      keyId,
      batchSize,
      runId,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      collections: reports,
      totals: sumReports(reports),
    };
  };
  const record = async (report: MigrationReport, errorSummary: string | null = null) => {
    if (!runId) return;
    await EncryptionMigrationRun.updateOne(
      { _id: runId },
      { $set: { status: report.status, finishedAt: new Date(report.finishedAt), durationMs: report.durationMs, report, errorSummary } },
    );
  };

  try {
    for (const name of collections) {
      const result = await migrateCollection(name, { dryRun, rotate, batchSize, currentKey: keyId, shouldStop, onProgress, heartbeat });
      reports.push(result.report);
      if (result.stopped) {
        stopped = true;
        break;
      }
    }
  } catch (err) {
    const report = finish('failed');
    await record(report, safeError(err)).catch(() => {});
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { report });
  }

  const totals = sumReports(reports);
  const report = finish(stopped ? 'interrupted' : totals.failed || totals.conflicts ? 'completed_with_errors' : 'completed');
  await record(report);
  return report;
};
