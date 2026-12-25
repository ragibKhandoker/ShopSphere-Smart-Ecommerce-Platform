// Database backups (docs/DATABASE_MAINTENANCE.md): making them, verifying them, listing, downloading, deleting, and
// retention. Backups are written by the app itself with the MongoDB driver (no mongodump binary is needed, which
// hosts like Render don't have): every collection, its indexes and its options, as canonical Extended JSON, gzipped
// and optionally encrypted (backupFormat.ts). On a replica set (Atlas) all collections are read from one snapshot.
//
// A backup is only marked verified after its file was read back in full: checksum, decryption, every document,
// and the document counts against what was written.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  Backup,
  BackupDestination,
  BackupStatus,
  BackupTrigger,
  BackupType,
  BackupVerification,
  DatabaseCollectionOption,
  MaintenanceOverview,
  MaintenanceTrigger,
  RetentionItem,
  RetentionReport,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { CRITICAL_COLLECTIONS, encryptionKey, maintenanceConfig, MAINTENANCE_COLLECTIONS } from '../../config/databaseMaintenance.ts';
import BackupSchedule from '../../models/BackupSchedule.ts';
import DatabaseBackup, { BACKUP_ID_RE } from '../../models/DatabaseBackup.ts';
import MaintenanceRun from '../../models/MaintenanceRun.ts';
import User from '../../models/User.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { audit } from '../auditLog.ts';
import { notifyMany } from '../notifications.ts';
import { BackupFormatError, readBackupFile, readPrefix, sha256File, writeBackupFile, parseDocument, type CollectionSource } from './backupFormat.ts';
import { clearTempFiles, FILE_EXTENSION, freeDiskBytes, locationLabel, openFile, removeFile, StorageError, storeFile, tempFile } from './backupStorage.ts';
import { currentLock, finishRun, isMaintenanceMode, recordEvent, safeError, setRunProgress, startLockedJob, startRun, withLock } from './state.ts';

type Id = mongoose.Types.ObjectId | string;
const db = () => mongoose.connection.db!;

// ---------- Ids, versions, collections ----------

export const newBackupId = (at = new Date()) => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const day = `${at.getUTCFullYear()}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}`;
  const time = `${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}`;
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const suffix = [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join('');
  return `bk_${day}_${time}_${suffix}`;
};

export const isBackupId = (id: string) => BACKUP_ID_RE.test(id);

const appVersion = () => {
  let version = '0.0.0';
  try {
    version = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version ?? version;
  } catch {
    // keep the default
  }
  const commit = (process.env.APP_VERSION || process.env.RENDER_GIT_COMMIT || '').slice(0, 12);
  return commit ? `${version} (${commit})` : version;
};

const mongoVersion = async () => {
  try {
    return String((await db().admin().command({ buildInfo: 1 })).version);
  } catch {
    return null;
  }
};

const isReplicaSet = async () => {
  try {
    const hello = await db().admin().command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    return false;
  }
};

/** Application collections: everything but maintenance itself, system collections and leftovers of a restore. */
export const applicationCollections = async () =>
  (await db().listCollections({ type: 'collection' }).toArray())
    .filter((c) => !(MAINTENANCE_COLLECTIONS as readonly string[]).includes(c.name) && !c.name.startsWith('system.') && !c.name.startsWith('__restore_'))
    .sort((a, b) => a.name.localeCompare(b.name));

const storageSize = async (name: string): Promise<number | null> => {
  try {
    const [s] = await db().collection(name).aggregate([{ $collStats: { storageStats: {} } }, { $project: { size: '$storageStats.size' } }]).toArray();
    return typeof s?.size === 'number' ? s.size : null;
  } catch {
    return null;
  }
};

export const listDatabaseCollections = async (): Promise<DatabaseCollectionOption[]> =>
  Promise.all(
    (await applicationCollections()).map(async (c) => ({
      name: c.name,
      documents: await db().collection(c.name).estimatedDocumentCount(),
      sizeBytes: await storageSize(c.name),
      critical: CRITICAL_COLLECTIONS.includes(c.name),
    })),
  );

// ---------- JSON ----------

type BackupDoc = {
  _id: Id;
  backupId: string;
  name: string;
  type: BackupType;
  trigger: BackupTrigger;
  status: BackupStatus;
  statusBeforeRestore?: BackupStatus | null;
  verified: boolean;
  verification: { ok: boolean; checkedAt: Date; checks: { name: string; ok: boolean; detail: string }[] } | null;
  destination: BackupDestination;
  storageKey?: string | null;
  encrypted: boolean;
  protected: boolean;
  sizeBytes: number | null;
  sha256: string | null;
  documents: number | null;
  collections: { name: string; documents: number; indexes: number }[];
  selected: string[];
  consistency: 'snapshot' | 'best-effort' | null;
  appVersion: string;
  mongoVersion: string | null;
  schedule: Id | null;
  createdBy: { _id: Id; name?: string } | Id | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  lastRestoredAt: Date | null;
  error: string | null;
  progress: { done: number; total: number; step: string } | null;
};

export const toBackup = (d: BackupDoc): BeforeJson<Backup> => {
  const by = d.createdBy && typeof d.createdBy === 'object' && 'name' in d.createdBy ? d.createdBy : null;
  return {
    id: d.backupId,
    name: d.name,
    type: d.type,
    trigger: d.trigger,
    status: d.status,
    verified: d.verified,
    verification: d.verification ? { ok: d.verification.ok, checkedAt: d.verification.checkedAt, checks: d.verification.checks.map(({ name, ok, detail }) => ({ name, ok, detail })) } : null,
    destination: d.destination,
    locationLabel: locationLabel(d.destination),
    encrypted: d.encrypted,
    protected: d.protected,
    sizeBytes: d.sizeBytes ?? null,
    documents: d.documents ?? null,
    collections: (d.collections ?? []).map(({ name, documents, indexes }) => ({ name, documents, indexes })),
    selected: d.selected ?? [],
    consistency: d.consistency ?? null,
    appVersion: d.appVersion ?? '',
    mongoVersion: d.mongoVersion ?? null,
    scheduleId: d.schedule ? String(d.schedule) : null,
    createdBy: by ? { id: String(by._id), name: by.name || 'Admin' } : null,
    createdAt: d.createdAt,
    startedAt: d.startedAt ?? null,
    completedAt: d.completedAt ?? null,
    lastRestoredAt: d.lastRestoredAt ?? null,
    error: d.error ?? null,
    progress: d.progress?.total ? { done: d.progress.done, total: d.progress.total, step: d.progress.step } : null,
  };
};

export const findBackup = async (backupId: string, withKey = false) => {
  if (!isBackupId(backupId)) return null;
  const q = DatabaseBackup.findOne({ backupId }).populate('createdBy', 'name');
  if (withKey) q.select('+storageKey');
  return (await q.lean()) as unknown as BackupDoc | null;
};

// ---------- Admin notices ----------

/** Tells every admin, in the app, that a maintenance job failed. Never throws. */
export const notifyAdmins = async (key: string, title: string, message: string) => {
  try {
    const admins = await User.find({ role: 'admin', isActive: { $ne: false } }).distinct('_id');
    if (admins.length) await notifyMany(admins, key, { type: 'system_update', preference: null, title, message, link: '/admin/database' });
  } catch (err) {
    console.error('[maintenance] Couldn’t notify the admins:', safeError(err));
  }
};

// ---------- Creating ----------

export interface CreateOptions {
  type: BackupType;
  collections?: string[];
  name?: string;
  destination?: BackupDestination;
  trigger: BackupTrigger;
  userId?: string | null;
  scheduleId?: string | null;
}

export type BackupProblem = 'busy' | 'storage_unavailable' | 'insufficient' | 'no_collections' | 'maintenance_mode';

const runTrigger = (trigger: BackupTrigger): MaintenanceTrigger => (trigger === 'scheduled' ? 'scheduled' : trigger === 'cli' ? 'cli' : trigger === 'pre_restore' ? 'system' : 'manual');

const defaultName = (type: BackupType, trigger: BackupTrigger, at: Date) => {
  const when = at.toISOString().slice(0, 16).replace('T', ' ');
  const kind = trigger === 'pre_restore' ? 'Before restore' : trigger === 'scheduled' ? 'Scheduled' : type === 'full' ? 'Full backup' : 'Selective backup';
  return `${kind} ${when} UTC`;
};

/** Checks the request and makes the record (pending). The work itself is performBackup. */
export const prepareBackup = async (o: CreateOptions): Promise<{ ok: true; doc: BackupDoc } | { ok: false; problem: BackupProblem; detail?: string }> => {
  const cfg = maintenanceConfig();
  const destination = o.destination ?? cfg.defaultDestination;
  if (!cfg.destinations.includes(destination)) return { ok: false, problem: 'storage_unavailable', detail: destination };
  if (destination === 'cloudinary' && !encryptionKey()) return { ok: false, problem: 'storage_unavailable', detail: 'encryption' };
  const existing = (await applicationCollections()).map((c) => c.name);
  const selected = o.type === 'selective' ? [...new Set(o.collections ?? [])].filter((n) => existing.includes(n)) : [];
  if (o.type === 'selective' && !selected.length) return { ok: false, problem: 'no_collections' };

  // Enough room for the file: about half of the data size after compression, plus the margin that must stay free.
  const free = await freeDiskBytes();
  if (free !== null) {
    let dataSize = 0;
    try {
      dataSize = Number((await db().stats()).dataSize) || 0;
    } catch {
      dataSize = 0;
    }
    const needed = Math.ceil(dataSize * 0.5) + cfg.minFreeBytes;
    if (free < needed) return { ok: false, problem: 'insufficient', detail: `${Math.round(free / 1048576)} MB free, about ${Math.round(needed / 1048576)} MB needed` };
  }

  const at = new Date();
  const doc = await DatabaseBackup.create({
    backupId: newBackupId(at),
    name: (o.name?.trim() || defaultName(o.type, o.trigger, at)).slice(0, 120),
    type: o.type,
    trigger: o.trigger,
    status: 'pending',
    destination,
    encrypted: Boolean(encryptionKey()),
    selected,
    appVersion: appVersion(),
    schedule: o.scheduleId ?? null,
    createdBy: o.userId ?? null,
  });
  return { ok: true, doc: doc.toObject() as unknown as BackupDoc };
};

const sourcesFor = async (names: string[], session: mongoose.mongo.ClientSession | undefined): Promise<CollectionSource[]> => {
  const infos = new Map((await db().listCollections({ type: 'collection' }).toArray()).map((c) => [c.name, c as { name: string; options?: Record<string, unknown> }]));
  const sources: CollectionSource[] = [];
  for (const name of names) {
    const indexes = (await db().collection(name).indexes())
      .filter((i) => i.name !== '_id_')
      .map(({ v: _v, ns: _ns, ...spec }) => spec as Record<string, unknown>);
    const options = { ...(infos.get(name)?.options ?? {}) };
    sources.push({
      header: { type: 'collection', name, indexes, options },
      documents: db().collection(name).find({}, { batchSize: 1000, ...(session && { session }) }),
    });
  }
  return sources;
};

/**
 * Writes, stores and verifies the backup of a prepared record, inside the given run. Never throws: the record and the
 * run say how it went. The caller holds the maintenance lock.
 */
export const performBackup = async (doc: BackupDoc, runId: string): Promise<{ ok: boolean; verified: boolean; error?: string }> => {
  const backupId = doc.backupId;
  const tmp = tempFile(backupId);
  await DatabaseBackup.updateOne({ backupId }, { $set: { status: 'running', startedAt: new Date(), error: null } });
  try {
    if (await isMaintenanceMode()) {
      // Only the restore itself writes its pre-restore backup during maintenance mode.
      if (doc.trigger !== 'pre_restore') throw new Error('The database is being restored');
    }
    const names = doc.type === 'full' ? (await applicationCollections()).map((c) => c.name) : doc.selected;
    const expected = (await Promise.all(names.map((n) => db().collection(n).estimatedDocumentCount()))).reduce((a, b) => a + b, 0) || 1;
    const key = encryptionKey();
    const write = async (snapshot: boolean) => {
      const session = snapshot ? mongoose.connection.getClient().startSession({ snapshot: true }) : undefined;
      try {
        return await writeBackupFile(tmp, {
          header: {
            type: 'header',
            format: 'shopsphere-backup',
            version: 1,
            backupId,
            createdAt: new Date().toISOString(),
            backupType: doc.type,
            collections: names,
            appVersion: doc.appVersion,
            mongoVersion: await mongoVersion(),
            consistency: snapshot ? 'snapshot' : 'best-effort',
          },
          sources: await sourcesFor(names, session),
          key,
          onDocuments: async (done, collection) => {
            const progress = { done: Math.min(done, expected), total: expected, step: `Writing ${collection}` };
            await Promise.all([DatabaseBackup.updateOne({ backupId }, { $set: { progress } }), setRunProgress(runId, progress)]);
          },
        });
      } finally {
        await session?.endSession().catch(() => {});
      }
    };
    let consistency: 'snapshot' | 'best-effort' = (await isReplicaSet()) ? 'snapshot' : 'best-effort';
    let written;
    try {
      written = await write(consistency === 'snapshot');
    } catch (err) {
      // Snapshots only reach back a few minutes (SnapshotTooOld) and need a replica set: then collection by collection.
      if (consistency !== 'snapshot') throw err;
      console.warn(`[maintenance] Snapshot backup not possible (${safeError(err)}), writing collection by collection`);
      consistency = 'best-effort';
      written = await write(false);
    }
    await setRunProgress(runId, { done: expected, total: expected, step: 'Storing the file' });
    const storageKey = await storeFile(doc.destination, backupId, tmp);
    const collections = await Promise.all(
      names.map(async (name) => ({ name, documents: written.counts[name] ?? 0, indexes: (await db().collection(name).indexes()).length })),
    );
    await DatabaseBackup.updateOne(
      { backupId },
      {
        $set: {
          storageKey,
          sizeBytes: written.sizeBytes,
          sha256: written.sha256,
          documents: written.documents,
          collections,
          consistency,
          mongoVersion: await mongoVersion(),
          completedAt: new Date(),
          progress: { done: expected, total: expected, step: 'Verifying' },
        },
      },
    );
    await setRunProgress(runId, { done: expected, total: expected, step: 'Verifying' });
    const verification = await verifyStored(backupId);
    const ok = verification.ok;
    await DatabaseBackup.updateOne(
      { backupId },
      { $set: { status: ok ? 'completed' : 'verification_failed', verified: ok, verification, progress: null, error: ok ? null : 'Verification failed' } },
    );
    const size = `${(written.sizeBytes / 1048576).toFixed(1)} MB`;
    await finishRun(runId, {
      status: ok ? 'completed' : 'failed',
      summary: `${written.documents.toLocaleString('en-US')} documents in ${names.length} collections, ${size}${ok ? ', verified' : ', verification failed'}`,
      errorSummary: ok ? null : verification.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; '),
    });
    if (!ok) await notifyAdmins(`maintenance:backup-unverified:${backupId}`, 'Backup failed verification', `The backup “${doc.name}” was written but failed its checks, so it can’t be restored. Open Database maintenance for details.`);
    return { ok: true, verified: ok };
  } catch (err) {
    const message = err instanceof StorageError || err instanceof BackupFormatError ? err.message : safeError(err);
    await fsp.rm(tmp, { force: true }).catch(() => {});
    await DatabaseBackup.updateOne({ backupId }, { $set: { status: 'failed', error: message, completedAt: new Date(), progress: null } });
    await finishRun(runId, { status: 'failed', summary: 'Backup failed', errorSummary: message });
    console.error(`[maintenance] Backup ${backupId} failed:`, message);
    await notifyAdmins(`maintenance:backup-failed:${backupId}`, 'Database backup failed', `The backup “${doc.name}” failed: ${message.slice(0, 200)}. Open Database maintenance for details.`);
    return { ok: false, verified: false, error: message };
  }
};

/** Starts a backup in the background (the request only waits for the checks). */
export const startBackup = async (o: CreateOptions): Promise<{ ok: true; backup: BeforeJson<Backup>; runId: string } | { ok: false; problem: BackupProblem; detail?: string }> => {
  if (await isMaintenanceMode()) return { ok: false, problem: 'maintenance_mode' };
  if (await currentLock()) return { ok: false, problem: 'busy' };
  const prepared = await prepareBackup(o);
  if (!prepared.ok) return prepared;
  const { doc } = prepared;
  const runId = await startRun({ kind: 'backup', name: doc.name, trigger: runTrigger(o.trigger), userId: o.userId ?? null, backupId: doc.backupId });
  const started = await startLockedJob(runId, 'backup', doc.name, async () => {
    const result = await performBackup(doc, runId);
    audit(null, {
      action: 'database.backup_created',
      category: 'security',
      severity: 'medium',
      status: result.ok && result.verified ? 'SUCCESS' : 'FAILED',
      description: `Database backup “${doc.name}” ${result.ok ? (result.verified ? 'created and verified' : 'created but failed verification') : 'failed'}`,
      actor: o.userId ? { id: o.userId } : null,
      resourceType: 'backup',
      resourceId: doc.backupId,
      metadata: { type: doc.type, trigger: o.trigger, destination: doc.destination },
    });
    if (o.scheduleId) {
      // Loaded here: schedules.ts itself starts backups through this module.
      const { afterScheduledBackup } = await import('./schedules.ts');
      await afterScheduledBackup(o.scheduleId, result.ok && result.verified, result.ok ? (result.verified ? null : 'Verification failed') : (result.error ?? 'Failed'));
    }
    // After a verified scheduled backup, old ones beyond the schedule's limit go (with all safeguards).
    if (result.verified && o.trigger === 'scheduled') await applyRetentionLocked(runId, 'scheduled', null).catch((err) => console.error('[maintenance] Retention failed:', safeError(err)));
  });
  if (!started) {
    await DatabaseBackup.updateOne({ backupId: doc.backupId }, { $set: { status: 'failed', error: 'Another maintenance job was running' } });
    await finishRun(runId, { status: 'failed', summary: 'Not started: another maintenance job is running', errorSummary: 'Busy' });
    return { ok: false, problem: 'busy' };
  }
  return { ok: true, backup: toBackup({ ...doc, status: 'pending' }), runId };
};

/** Command line: a backup in the foreground. */
export const createBackupNow = async (o: CreateOptions) => {
  const prepared = await prepareBackup(o);
  if (!prepared.ok) throw new Error(`Backup not started: ${prepared.problem}${prepared.detail ? ` (${prepared.detail})` : ''}`);
  const runId = await startRun({ kind: 'backup', name: prepared.doc.name, trigger: 'cli', backupId: prepared.doc.backupId });
  const result = await withLock(runId, 'backup', prepared.doc.name, () => performBackup(prepared.doc, runId));
  if (!result.ok) {
    await DatabaseBackup.updateOne({ backupId: prepared.doc.backupId }, { $set: { status: 'failed', error: 'Another maintenance job was running' } });
    await finishRun(runId, { status: 'failed', summary: 'Not started: busy', errorSummary: 'Busy' });
    throw new Error('Another maintenance job is running. Try again when it has finished.');
  }
  return { backupId: prepared.doc.backupId, ...result.value };
};

// ---------- Verifying ----------

const check = (name: string, ok: boolean, detail: string) => ({ name, ok, detail });

/** Reads the stored file back in full and checks it against the record. Never throws. */
export const verifyStored = async (backupId: string): Promise<BeforeJson<BackupVerification> & { checkedAt: Date }> => {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const done = (ok = checks.every((c) => c.ok)) => ({ ok, checkedAt: new Date(), checks });
  const doc = await findBackup(backupId, true);
  if (!doc?.storageKey) {
    checks.push(check('File exists', false, 'No file is recorded for this backup'));
    return done(false);
  }
  let opened;
  try {
    opened = await openFile(doc.destination, backupId, doc.storageKey);
    checks.push(check('File exists', true, locationLabel(doc.destination)));
  } catch (err) {
    checks.push(check('File exists', false, err instanceof StorageError ? err.message : safeError(err)));
    return done(false);
  }
  try {
    const { size } = await fsp.stat(opened.file);
    checks.push(check('Size', size > 0 && (doc.sizeBytes === null || size === doc.sizeBytes), `${size.toLocaleString('en-US')} bytes${doc.sizeBytes !== null && size !== doc.sizeBytes ? `, expected ${doc.sizeBytes.toLocaleString('en-US')}` : ''}`));
    const sha = await sha256File(opened.file);
    checks.push(check('Checksum (SHA-256)', !doc.sha256 || sha === doc.sha256, doc.sha256 ? (sha === doc.sha256 ? 'Matches the checksum taken when it was written' : 'Different from when it was written: the file changed') : 'No checksum recorded'));
    const prefix = await readPrefix(opened.file);
    checks.push(check('Encryption', prefix.encrypted === doc.encrypted, prefix.encrypted ? 'AES-256-GCM, authenticated' : 'Not encrypted'));

    const counts: Record<string, number> = {};
    let current = '';
    let headerOk = false;
    let end: { documents: number; counts: Record<string, number> } | null = null;
    for await (const line of readBackupFile(opened.file, encryptionKey())) {
      if (line.kind === 'header') headerOk = line.header.format === 'shopsphere-backup' && line.header.backupId === backupId;
      else if (line.kind === 'collection') {
        current = line.header.name;
        counts[current] = 0;
      } else if (line.kind === 'document') {
        parseDocument(line.line);
        counts[current] += 1;
      } else end = line.end;
    }
    checks.push(check('Archive', headerOk && end !== null, headerOk ? (end ? 'Decrypted, decompressed and read to the end' : 'The end of the file is missing: it is cut off') : 'The header doesn’t belong to this backup'));
    const recorded = Object.fromEntries((doc.collections ?? []).map((c) => [c.name, c.documents]));
    const countsOk = end !== null && Object.entries(end.counts).every(([n, c]) => counts[n] === c && (recorded[n] === undefined || recorded[n] === c)) && Object.keys(counts).length === Object.keys(end.counts).length;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    checks.push(check('Contents', countsOk, `${total.toLocaleString('en-US')} documents in ${Object.keys(counts).length} collections${countsOk ? ', as written' : ', different from what was written'}`));
  } catch (err) {
    checks.push(check('Archive', false, err instanceof BackupFormatError ? err.message : `Couldn’t be read: ${safeError(err)}`));
  } finally {
    await opened.done().catch(() => {});
  }
  return done();
};

export type VerifyProblem = 'not_found' | 'not_verifiable';

/** Starts a verification in the background. Not while it is being written or restored. */
export const startVerify = async (backupId: string, trigger: MaintenanceTrigger, userId: string | null): Promise<{ ok: true; runId: string } | { ok: false; problem: VerifyProblem }> => {
  const doc = await findBackup(backupId);
  if (!doc) return { ok: false, problem: 'not_found' };
  if (!['completed', 'verification_failed', 'restored'].includes(doc.status)) return { ok: false, problem: 'not_verifiable' };
  const runId = await startRun({ kind: 'verify', name: `Verify ${doc.name}`, trigger, userId, backupId });
  void (async () => {
    const verification = await verifyStored(backupId);
    const status = doc.status === 'restored' ? 'restored' : verification.ok ? 'completed' : 'verification_failed';
    await DatabaseBackup.updateOne({ backupId, status: doc.status }, { $set: { verified: verification.ok, verification, status } });
    await finishRun(runId, {
      status: verification.ok ? 'completed' : 'failed',
      summary: verification.ok ? 'All checks passed' : `${verification.checks.filter((c) => !c.ok).length} checks failed`,
      errorSummary: verification.ok ? null : verification.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; '),
    });
    audit(null, {
      action: 'database.backup_verified',
      category: 'security',
      status: verification.ok ? 'SUCCESS' : 'FAILED',
      description: `Database backup “${doc.name}” ${verification.ok ? 'verified' : 'failed verification'}`,
      actor: userId ? { id: userId } : null,
      resourceType: 'backup',
      resourceId: backupId,
    });
  })().catch((err) => console.error('[maintenance] Verification failed:', safeError(err)));
  return { ok: true, runId };
};

// ---------- Listing, changing, deleting, downloading ----------

export interface BackupListFilters {
  status: BackupStatus | 'all';
  type: BackupType | 'all';
  trigger: BackupTrigger | 'all';
  from?: string;
  to?: string;
  sort: 'createdAt' | 'sizeBytes' | 'name';
  sortOrder: 'asc' | 'desc';
  page: number;
  limit: number;
}

export const listBackups = async (f: BackupListFilters) => {
  const createdAt = {
    ...(f.from && { $gte: new Date(`${f.from}T00:00:00.000Z`) }),
    ...(f.to && { $lt: new Date(new Date(`${f.to}T00:00:00.000Z`).getTime() + 86_400_000) }),
  };
  const match: Record<string, unknown> = {
    ...(f.status === 'all' ? { status: { $ne: 'deleted' } } : { status: f.status }),
    ...(f.type !== 'all' && { type: f.type }),
    ...(f.trigger !== 'all' && { trigger: f.trigger }),
    ...(Object.keys(createdAt).length && { createdAt }),
  };
  const [docs, total] = await Promise.all([
    DatabaseBackup.find(match)
      .sort({ [f.sort]: f.sortOrder === 'asc' ? 1 : -1, _id: -1 })
      .skip((f.page - 1) * f.limit)
      .limit(f.limit)
      .populate('createdBy', 'name')
      .lean(),
    DatabaseBackup.countDocuments(match),
  ]);
  return { backups: (docs as unknown as BackupDoc[]).map(toBackup), total, page: f.page, pages: Math.max(1, Math.ceil(total / f.limit)) };
};

export const updateBackup = async (backupId: string, change: { protected?: boolean; name?: string }) => {
  if (!isBackupId(backupId)) return null;
  await DatabaseBackup.updateOne({ backupId, status: { $ne: 'deleted' } }, { $set: { ...(change.protected !== undefined && { protected: change.protected }), ...(change.name && { name: change.name }) } });
  const doc = await findBackup(backupId);
  return doc ? toBackup(doc) : null;
};

/** The newest verified backup that still has its file. */
const newestVerified = async () =>
  DatabaseBackup.findOne({ verified: true, status: { $in: ['completed', 'restored'] } })
    .sort({ createdAt: -1 })
    .select('backupId')
    .lean();

export type DeleteProblem = 'not_found' | 'protected' | 'in_use' | 'last_verified' | 'busy';

export const deleteBackup = async (backupId: string, userId: string | null, trigger: MaintenanceTrigger = 'manual'): Promise<{ ok: true; name: string } | { ok: false; problem: DeleteProblem }> => {
  const doc = await findBackup(backupId, true);
  if (!doc || doc.status === 'deleted') return { ok: false, problem: 'not_found' };
  if (doc.protected) return { ok: false, problem: 'protected' };
  if (['pending', 'running', 'restoring'].includes(doc.status)) return { ok: false, problem: 'in_use' };
  const lock = await currentLock();
  if (lock && lock.kind === 'restore') return { ok: false, problem: 'busy' };
  const newest = await newestVerified();
  if (newest?.backupId === backupId) return { ok: false, problem: 'last_verified' };
  await removeFile(doc.destination, backupId, doc.storageKey ?? null);
  await DatabaseBackup.updateOne({ backupId }, { $set: { status: 'deleted', deletedAt: new Date(), storageKey: null, verified: false } });
  await recordEvent({ kind: 'delete', name: `Deleted ${doc.name}`, trigger, userId, backupId, summary: `${doc.sizeBytes ? `${(doc.sizeBytes / 1048576).toFixed(1)} MB` : 'Backup'} removed` });
  return { ok: true, name: doc.name };
};

export type DownloadProblem = 'not_found' | 'not_ready' | 'missing';

/** The file to send, for completed backups. `done()` removes a downloaded Cloudinary copy afterwards. */
export const openDownload = async (backupId: string): Promise<{ ok: true; file: string; fileName: string; size: number; name: string; done: () => Promise<void> } | { ok: false; problem: DownloadProblem }> => {
  const doc = await findBackup(backupId, true);
  if (!doc || doc.status === 'deleted') return { ok: false, problem: 'not_found' };
  if (!['completed', 'restored'].includes(doc.status) || !doc.storageKey) return { ok: false, problem: 'not_ready' };
  try {
    const opened = await openFile(doc.destination, backupId, doc.storageKey);
    const { size } = await fsp.stat(opened.file);
    return { ok: true, file: opened.file, size, name: doc.name, fileName: `shopsphere-${backupId}${FILE_EXTENSION}`, done: opened.done };
  } catch (err) {
    if (err instanceof StorageError && err.code === 'missing') return { ok: false, problem: 'missing' };
    throw err;
  }
};

// ---------- Retention ----------

const item = (d: BackupDoc, reason: string): RetentionItem => ({ id: d.backupId, name: d.name, createdAt: d.createdAt.toISOString(), sizeBytes: d.sizeBytes ?? null, reason });

/**
 * Which backups retention would remove, and why each other one stays. Safeguards: protected backups, backups being
 * written or restored, manual and command-line backups, and the newest verified backup always stay; and nothing is
 * removed if it would leave no verified backup at all.
 */
export const retentionPlan = async (): Promise<RetentionReport> => {
  const cfg = maintenanceConfig();
  const docs = (await DatabaseBackup.find({ status: { $in: ['completed', 'restored', 'verification_failed', 'restoring', 'running', 'pending'] } })
    .sort({ createdAt: -1 })
    .lean()) as unknown as BackupDoc[];
  const schedules = new Map((await BackupSchedule.find().select('name keepLast').lean()).map((s) => [String(s._id), s]));
  const newest = docs.find((d) => d.verified && ['completed', 'restored'].includes(d.status));
  const remove: RetentionItem[] = [];
  const keep: RetentionItem[] = [];
  const seen = new Map<string, number>();
  const now = Date.now();
  const countForSchedule = (d: BackupDoc) => {
    const key = d.schedule ? String(d.schedule) : 'none';
    const n = (seen.get(key) ?? 0) + (d.verified ? 1 : 0);
    seen.set(key, n);
    return { n, schedule: schedules.get(key) };
  };
  for (const d of docs) {
    const age = now - new Date(d.createdAt).getTime();
    if (d.protected) keep.push(item(d, 'Protected'));
    else if (['running', 'pending', 'restoring'].includes(d.status)) keep.push(item(d, 'In use right now'));
    else if (newest && d.backupId === newest.backupId) {
      // Kept anyway, but it is one of its schedule's latest: not counting it would keep one too many.
      if (d.trigger === 'scheduled') countForSchedule(d);
      keep.push(item(d, 'The newest verified backup'));
    } else if (d.status === 'verification_failed') {
      if (age > 7 * 86_400_000) remove.push(item(d, 'Failed verification more than 7 days ago: it can’t be restored'));
      else keep.push(item(d, 'Failed verification: kept 7 days to look into'));
    } else if (d.trigger === 'pre_restore') {
      if (age > cfg.preRestoreKeepDays * 86_400_000) remove.push(item(d, `Made before a restore more than ${cfg.preRestoreKeepDays} days ago`));
      else keep.push(item(d, `Made before a restore: kept ${cfg.preRestoreKeepDays} days`));
    } else if (d.trigger === 'scheduled') {
      const { n, schedule } = countForSchedule(d);
      const limit = schedule?.keepLast ?? 7;
      if (!d.verified) remove.push(item(d, 'Scheduled backup that isn’t verified'));
      else if (n > limit) remove.push(item(d, `Older than the latest ${limit} of “${schedule?.name ?? 'a deleted schedule'}”`));
      else keep.push(item(d, `One of the latest ${limit} of “${schedule?.name ?? 'a deleted schedule'}”`));
    } else keep.push(item(d, 'Made by hand: removed only by hand'));
  }
  // Never leave no verified backup behind.
  const verifiedKept = docs.filter((d) => d.verified && keep.some((k) => k.id === d.backupId)).length;
  if (verifiedKept === 0) return { remove: [], keep: [...keep, ...remove.map((r) => ({ ...r, reason: 'Kept: it is needed so at least one verified backup remains' }))], freedBytes: 0 };
  return { remove, keep, freedBytes: remove.reduce((s, r) => s + (r.sizeBytes ?? 0), 0) };
};

/** Removes what the plan says, inside a run. The caller holds the lock. */
export const applyRetentionLocked = async (parentRunId: string | null, trigger: MaintenanceTrigger, userId: string | null) => {
  const plan = await retentionPlan();
  const runId = await startRun({ kind: 'retention', name: 'Backup retention', trigger, userId });
  const removed: RetentionItem[] = [];
  const errors: string[] = [];
  for (const r of plan.remove) {
    try {
      const doc = await findBackup(r.id, true);
      if (!doc || doc.protected || !['completed', 'restored', 'verification_failed'].includes(doc.status)) continue;
      await removeFile(doc.destination, doc.backupId, doc.storageKey ?? null);
      await DatabaseBackup.updateOne({ backupId: doc.backupId }, { $set: { status: 'deleted', deletedAt: new Date(), storageKey: null, verified: false } });
      removed.push(r);
    } catch (err) {
      errors.push(`${r.id}: ${safeError(err)}`);
    }
  }
  const report = { remove: removed, keep: plan.keep, freedBytes: removed.reduce((s, r) => s + (r.sizeBytes ?? 0), 0) };
  await finishRun(runId, {
    status: errors.length ? (removed.length ? 'partial' : 'failed') : 'completed',
    summary: `${removed.length} old backups removed${parentRunId ? ' after a verified backup' : ''}`,
    retention: report,
    errorSummary: errors.length ? errors.join('; ') : null,
  });
  if (removed.length) {
    audit(null, {
      action: 'database.retention_applied',
      category: 'security',
      severity: 'medium',
      description: `${removed.length} old database backups removed by the retention policy`,
      actor: userId ? { id: userId } : null,
      resourceType: 'maintenance',
      resourceId: runId,
      metadata: { removed: removed.length, freedBytes: report.freedBytes, trigger },
    });
  }
  return { runId, report };
};

export const startRetention = async (userId: string | null): Promise<{ ok: true; runId: string } | { ok: false }> => {
  const holder = await startRun({ kind: 'retention_preview', name: 'Retention (started by hand)', trigger: 'manual', userId });
  const started = await startLockedJob(holder, 'retention', 'Backup retention', async () => {
    const { runId } = await applyRetentionLocked(null, 'manual', userId);
    await finishRun(holder, { status: 'completed', summary: `Applied in run ${runId}` });
  });
  if (!started) {
    await finishRun(holder, { status: 'failed', summary: 'Not started: busy', errorSummary: 'Busy' });
    return { ok: false };
  }
  return { ok: true, runId: holder };
};

// ---------- Importing a file (disaster recovery) ----------

/**
 * Registers a backup file copied from elsewhere (a download, another server) so it can be verified and restored.
 * Command line only. The file is copied into the backup folder under a new id.
 */
export const importBackupFile = async (source: string, userId: string | null = null) => {
  const resolved = path.resolve(source);
  await readPrefix(resolved);
  let header: { backupType: BackupType; collections: string[]; createdAt: string; appVersion: string } | null = null;
  const counts: Record<string, number> = {};
  let current = '';
  for await (const line of readBackupFile(resolved, encryptionKey())) {
    if (line.kind === 'header') header = line.header;
    else if (line.kind === 'collection') counts[(current = line.header.name)] = 0;
    else if (line.kind === 'document') counts[current] += 1;
  }
  if (!header) throw new BackupFormatError('The backup has no header');
  const backupId = newBackupId();
  const tmp = tempFile(backupId);
  await fsp.copyFile(resolved, tmp);
  const prefix = await readPrefix(tmp);
  const sha256 = await sha256File(tmp);
  const storageKey = await storeFile('local', backupId, tmp);
  await DatabaseBackup.create({
    backupId,
    name: `Imported ${header.createdAt.slice(0, 16).replace('T', ' ')} UTC`,
    type: header.backupType,
    trigger: 'imported',
    status: 'completed',
    destination: 'local',
    storageKey,
    encrypted: prefix.encrypted,
    sizeBytes: prefix.size,
    sha256,
    documents: Object.values(counts).reduce((a, b) => a + b, 0),
    collections: Object.entries(counts).map(([name, documents]) => ({ name, documents, indexes: 0 })),
    selected: header.backupType === 'selective' ? header.collections : [],
    appVersion: header.appVersion,
    createdBy: userId,
    startedAt: new Date(),
    completedAt: new Date(),
  });
  const verification = await verifyStored(backupId);
  await DatabaseBackup.updateOne({ backupId }, { $set: { verified: verification.ok, verification, status: verification.ok ? 'completed' : 'verification_failed' } });
  return { backupId, verified: verification.ok };
};

// ---------- At start ----------

/**
 * After a restart: backups left "running" or "pending" by a stopped server are marked failed (their partial files
 * removed), and "restoring" ones go back to what they were. Temporary files are cleared. Only when no live job holds
 * the lock (another server may be working).
 */
export const recoverBackups = async () => {
  if (await currentLock()) return;
  const stale = await DatabaseBackup.find({ status: { $in: ['running', 'pending'] } }).select('backupId').lean();
  for (const b of stale) {
    await DatabaseBackup.updateOne({ backupId: b.backupId }, { $set: { status: 'failed', error: 'Interrupted: the server stopped before it finished', progress: null } });
  }
  const restoring = await DatabaseBackup.find({ status: 'restoring' }).select('backupId statusBeforeRestore').lean();
  for (const b of restoring) {
    await DatabaseBackup.updateOne({ backupId: b.backupId }, { $set: { status: b.statusBeforeRestore ?? 'completed', statusBeforeRestore: null, progress: null } });
  }
  await clearTempFiles();
  if (stale.length) await notifyAdmins(`maintenance:interrupted:${Date.now()}`, 'Backup interrupted', `${stale.length} backup(s) stopped when the server restarted and were marked failed.`);
};

// ---------- Overview ----------

export const maintenanceOverview = async (): Promise<BeforeJson<MaintenanceOverview>> => {
  const cfg = maintenanceConfig();
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const [last, available, storage, lastCleanup, pending, next, failed, lock, mode, free] = await Promise.all([
    DatabaseBackup.findOne({ status: { $in: ['completed', 'restored'] } }).sort({ createdAt: -1 }).lean(),
    DatabaseBackup.countDocuments({ status: { $in: ['completed', 'restored', 'verification_failed'] } }),
    DatabaseBackup.aggregate([{ $match: { status: { $in: ['completed', 'restored', 'verification_failed'] } } }, { $group: { _id: null, bytes: { $sum: { $ifNull: ['$sizeBytes', 0] } } } }]),
    MaintenanceRun.findOne({ kind: 'cleanup', status: { $ne: 'running' } }).sort({ startedAt: -1 }).lean(),
    BackupSchedule.countDocuments({ enabled: true, nextRunAt: { $ne: null } }),
    BackupSchedule.findOne({ enabled: true, nextRunAt: { $ne: null } }).sort({ nextRunAt: 1 }).select('nextRunAt').lean(),
    MaintenanceRun.countDocuments({ status: 'failed', startedAt: { $gte: monthAgo } }),
    currentLock(),
    isMaintenanceMode(),
    freeDiskBytes(),
  ]);
  return {
    lastSuccessfulBackup: last ? { id: last.backupId, name: last.name, at: last.completedAt ?? last.createdAt, verified: Boolean(last.verified) } : null,
    availableBackups: available,
    storageUsedBytes: storage[0]?.bytes ?? 0,
    lastCleanup: lastCleanup ? { at: lastCleanup.startedAt, status: lastCleanup.status, name: lastCleanup.name } : null,
    pendingScheduledBackups: pending,
    nextScheduledBackup: next?.nextRunAt ?? null,
    failedJobs: failed,
    busy: lock ? { kind: lock.kind, name: lock.name, runId: lock.runId, startedAt: lock.startedAt } : null,
    maintenanceMode: mode,
    config: {
      environment: cfg.environment,
      destinations: cfg.destinations,
      defaultDestination: cfg.defaultDestination,
      encryption: cfg.encryption,
      restoreEnabled: cfg.restoreEnabled,
      production: cfg.production,
      freeDiskBytes: free,
    },
  };
};

