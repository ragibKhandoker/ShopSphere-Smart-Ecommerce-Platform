// Restoring a backup (docs/DATABASE_MAINTENANCE.md, "Restore"). Destructive, so it goes step by step, holding the
// maintenance lock (no backup, clean-up or second restore meanwhile):
//
//   1. the backup must be completed and verified, and is verified again now (checksum, decryption, every document);
//   2. a full backup of the current data is made first (on by default; required in production) and must verify;
//   3. maintenance mode: every server refuses changes (503 MAINTENANCE_MODE) until the restore ends;
//   4. each collection is loaded into a staging collection (__restore_<run>_<name>) with its indexes, and its count
//      checked against the backup; until here nothing of the live data has changed, and any failure just drops the
//      staging collections;
//   5. the staging collections replace the live ones (renameCollection with dropTarget), one by one; the audit log's
//      own entries about restores are carried over first, so going back in time can't hide that it was done;
//   6. maintenance mode ends, and a health check reads every restored collection back.
//
// Collections created after the backup are left as they are. Maintenance's own collections (backups, history,
// schedules, state) are never replaced. Photo files are not part of a database backup.

import type { MaintenanceTrigger } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { encryptionKey, maintenanceConfig, MAINTENANCE_COLLECTIONS } from '../../config/databaseMaintenance.ts';
import AuditLog from '../../models/AuditLog.ts';
import DatabaseBackup from '../../models/DatabaseBackup.ts';
import { audit, recordAudit } from '../auditLog.ts';
import { parseDocument, readBackupFile, type CollectionHeader } from './backupFormat.ts';
import { findBackup, notifyAdmins, performBackup, prepareBackup, verifyStored } from './backups.ts';
import { openFile } from './backupStorage.ts';
import { currentLock, finishRun, safeError, setMaintenanceMode, setRunProgress, startLockedJob, startRun, withLock } from './state.ts';

const db = () => mongoose.connection.db!;
const BATCH = 1000;

export type RestoreProblem = 'not_found' | 'not_restorable' | 'busy' | 'disabled';

export interface RestoreOptions {
  backupId: string;
  userId: string | null;
  trigger: MaintenanceTrigger;
  preRestoreBackup: boolean;
}

/** Whether this backup may be restored now. */
export const checkRestorable = async (backupId: string, trigger: MaintenanceTrigger): Promise<{ ok: true } | { ok: false; problem: RestoreProblem }> => {
  if (trigger !== 'cli' && !maintenanceConfig().restoreEnabled) return { ok: false, problem: 'disabled' };
  const doc = await findBackup(backupId);
  if (!doc || doc.status === 'deleted') return { ok: false, problem: 'not_found' };
  if (!['completed', 'restored'].includes(doc.status) || !doc.verified) return { ok: false, problem: 'not_restorable' };
  if (await currentLock()) return { ok: false, problem: 'busy' };
  return { ok: true };
};

const stagingName = (runId: string, name: string) => `__restore_${runId.slice(-8)}_${name}`;

const dropStaging = async (prefix: string) => {
  const names = (await db().listCollections({ name: { $regex: `^${prefix}` } }, { nameOnly: true }).toArray()).map((c) => c.name);
  for (const n of names) await db().dropCollection(n).catch(() => {});
};

/** Every left-over staging collection (a server that stopped mid-restore): dropped at start, when nothing runs. */
export const dropAllStaging = async () => {
  if (await currentLock()) return;
  await dropStaging('__restore_');
};

/**
 * Copies the audit entries about restores that the backup doesn't have into its staged audit log. Returns how many.
 * Without this a restore would remove the record of itself being started, and of every restore since the backup.
 */
const carryRestoreAudit = async (staging: string) => {
  const entries = await AuditLog.collection.find({ action: /^database\.restore_/ }).toArray();
  if (!entries.length) return 0;
  const target = db().collection(staging);
  const there = new Set((await target.find({ _id: { $in: entries.map((e) => e._id) } }, { projection: { _id: 1 } }).toArray()).map((e) => String(e._id)));
  const missing = entries.filter((e) => !there.has(String(e._id)));
  if (missing.length) await target.insertMany(missing);
  return missing.length;
};

/** The work of a restore, inside the run, holding the lock. Never throws. */
const performRestore = async (runId: string, { backupId, userId, trigger, preRestoreBackup }: RestoreOptions) => {
  const doc = (await findBackup(backupId, true))!;
  const startedAt = new Date();
  const step = (done: number, total: number, text: string) => setRunProgress(runId, { done, total, step: text });
  const swapped: string[] = [];
  let preBackupId: string | null = null;
  await DatabaseBackup.updateOne({ backupId }, { $set: { status: 'restoring', statusBeforeRestore: doc.status } });
  try {
    // 1. Verified again, now.
    await step(1, 6, 'Verifying the backup');
    const verification = await verifyStored(backupId);
    await DatabaseBackup.updateOne({ backupId }, { $set: { verification, verified: verification.ok } });
    if (!verification.ok) throw new Error(`The backup failed verification: ${verification.checks.filter((c) => !c.ok).map((c) => c.detail).join('; ')}`);

    // 2. A backup of what is there now.
    if (preRestoreBackup) {
      await step(2, 6, 'Backing up the current data');
      const prepared = await prepareBackup({ type: 'full', trigger: 'pre_restore', userId, name: `Before restoring ${doc.name}`.slice(0, 120) });
      if (!prepared.ok) throw new Error(`The backup of the current data couldn’t be made (${prepared.problem}${prepared.detail ? `: ${prepared.detail}` : ''})`);
      preBackupId = prepared.doc.backupId;
      const preRun = await startRun({ kind: 'backup', name: prepared.doc.name, trigger: 'system', userId, backupId: preBackupId });
      const pre = await performBackup(prepared.doc, preRun);
      if (!pre.ok || !pre.verified) throw new Error('The backup of the current data failed or didn’t verify, so nothing was restored');
    }

    // 3. No changes from here on.
    await setMaintenanceMode(true, `Restoring ${backupId}`);

    // 4. Into staging collections.
    const opened = await openFile(doc.destination, backupId, doc.storageKey!);
    const loaded: { name: string; staging: string; count: number; header: CollectionHeader }[] = [];
    let endCounts: Record<string, number> | null = null;
    try {
      let current: { name: string; staging: string; count: number; header: CollectionHeader } | null = null;
      let batch: Record<string, unknown>[] = [];
      const flush = async () => {
        if (!current || !batch.length) return;
        await db().collection(current.staging).insertMany(batch, { ordered: true, bypassDocumentValidation: true });
        current.count += batch.length;
        batch = [];
      };
      const finishCollection = async () => {
        if (!current) return;
        await flush();
        if (current.header.indexes.length) {
          await db().collection(current.staging).createIndexes(current.header.indexes as never);
        }
        loaded.push(current);
      };
      const total = doc.documents ?? 1;
      let done = 0;
      for await (const line of readBackupFile(opened.file, encryptionKey())) {
        if (line.kind === 'collection') {
          await finishCollection();
          const name = line.header.name;
          if ((MAINTENANCE_COLLECTIONS as readonly string[]).includes(name) || name.startsWith('system.')) {
            current = null;
            continue;
          }
          const staging = stagingName(runId, name);
          await db().dropCollection(staging).catch(() => {});
          const { autoIndexId: _a, ...options } = line.header.options as Record<string, unknown>;
          await db().createCollection(staging, options);
          current = { name, staging, count: 0, header: line.header };
        } else if (line.kind === 'document' && current) {
          batch.push(parseDocument(line.line));
          done += 1;
          if (batch.length >= BATCH) {
            await flush();
            await step(Math.min(done, total), total, `Loading ${current.name}`);
          }
        } else if (line.kind === 'end') {
          await finishCollection();
          current = null;
          endCounts = line.end.counts;
        }
      }
    } finally {
      await opened.done().catch(() => {});
    }
    if (!endCounts) throw new Error('The backup file ended early');
    for (const l of loaded) {
      const inStaging = await db().collection(l.staging).countDocuments();
      if (inStaging !== endCounts[l.name] || inStaging !== l.count) throw new Error(`${l.name}: ${inStaging} documents loaded, ${endCounts[l.name]} expected`);
    }

    // 5. Replace the live collections.
    await step(5, 6, 'Replacing the collections');
    const auditLog = loaded.find((l) => l.name === AuditLog.collection.name);
    const carried = auditLog ? await carryRestoreAudit(auditLog.staging) : 0;
    for (const l of loaded) {
      await db().renameCollection(l.staging, l.name, { dropTarget: true });
      swapped.push(l.name);
    }

    // 6. Open again, and read everything back.
    await setMaintenanceMode(false);
    await step(6, 6, 'Checking the restored data');
    await db().command({ ping: 1 });
    const problems: string[] = [];
    for (const l of loaded) {
      const n = await db().collection(l.name).countDocuments();
      // TTL indexes may already have removed expired documents: fewer is fine for those collections.
      const ttl = l.header.indexes.some((i) => typeof i.expireAfterSeconds === 'number');
      const expected = l.count + (l === auditLog ? carried : 0);
      // Requests write to the audit log all the time, so it may already have newer entries.
      const fine = n === expected || (l === auditLog && n > expected) || (ttl && n < expected);
      if (!fine) problems.push(`${l.name}: ${n} of ${expected}`);
    }
    if (problems.length) throw new Error(`Restored, but the check found differences: ${problems.join(', ')}`);

    await DatabaseBackup.updateOne({ backupId }, { $set: { status: 'restored', statusBeforeRestore: null, lastRestoredAt: new Date() } });
    const documents = loaded.reduce((s, l) => s + l.count, 0);
    await finishRun(runId, {
      status: 'completed',
      summary: `${loaded.length} collections, ${documents.toLocaleString('en-US')} documents restored${preBackupId ? `; current data saved first as ${preBackupId}` : ''}`,
    });
    // Written after the swap, so it is in the restored audit log.
    audit(null, {
      action: 'database.restore_completed',
      category: 'security',
      severity: 'high',
      description: `Database restored from backup “${doc.name}”`,
      actor: userId ? { id: userId } : null,
      resourceType: 'backup',
      resourceId: backupId,
      metadata: { collections: loaded.length, documents, trigger, preRestoreBackup: preBackupId ?? 'none', startedAt: startedAt.toISOString() },
    });
    return { ok: true as const, preBackupId };
  } catch (err) {
    const message = safeError(err);
    await setMaintenanceMode(false).catch(() => {});
    await dropStaging(`__restore_${runId.slice(-8)}_`).catch(() => {});
    await DatabaseBackup.updateOne({ backupId }, { $set: { status: doc.status, statusBeforeRestore: null } });
    const partial = swapped.length > 0;
    const advice = partial
      ? ` ${swapped.length} collections were already replaced (${swapped.join(', ')}).${preBackupId ? ` Restore ${preBackupId} to go back to the data before the restore.` : ''}`
      : ' The live data was not changed.';
    await finishRun(runId, { status: 'failed', summary: partial ? 'Restore stopped part-way' : 'Restore failed, nothing changed', errorSummary: message + advice });
    audit(null, {
      action: 'database.restore_failed',
      category: 'security',
      severity: 'high',
      status: 'FAILED',
      description: `Database restore from “${doc.name}” failed${partial ? ' part-way' : ''}`,
      actor: userId ? { id: userId } : null,
      resourceType: 'backup',
      resourceId: backupId,
      metadata: { replaced: swapped.length, trigger },
    });
    await notifyAdmins(`maintenance:restore-failed:${runId}`, 'Database restore failed', `${message.slice(0, 200)}.${advice}`.slice(0, 400));
    console.error(`[maintenance] Restore of ${backupId} failed:`, message);
    return { ok: false as const, error: message + advice, preBackupId };
  }
};

/** Starts a restore in the background, from the dashboard. */
export const startRestore = async (o: RestoreOptions): Promise<{ ok: true; runId: string } | { ok: false; problem: RestoreProblem }> => {
  const check = await checkRestorable(o.backupId, o.trigger);
  if (!check.ok) return check;
  const doc = (await findBackup(o.backupId))!;
  const runId = await startRun({ kind: 'restore', name: `Restore ${doc.name}`, trigger: o.trigger, userId: o.userId, backupId: o.backupId });
  // Saved before the work begins: the restore carries it over into the restored audit log.
  await recordAudit(null, {
    action: 'database.restore_started',
    category: 'security',
    severity: 'high',
    description: `Database restore from backup “${doc.name}” started`,
    actor: o.userId ? { id: o.userId } : null,
    resourceType: 'backup',
    resourceId: o.backupId,
    metadata: { preRestoreBackup: o.preRestoreBackup, trigger: o.trigger },
  });
  const started = await startLockedJob(runId, 'restore', `Restore ${doc.name}`, async () => {
    await performRestore(runId, o);
  });
  if (!started) {
    await finishRun(runId, { status: 'failed', summary: 'Not started: another maintenance job is running', errorSummary: 'Busy' });
    return { ok: false, problem: 'busy' };
  }
  return { ok: true, runId };
};

/** Command line: a restore in the foreground. */
export const restoreNow = async (o: Omit<RestoreOptions, 'trigger'>) => {
  const check = await checkRestorable(o.backupId, 'cli');
  if (!check.ok) throw new Error(`The backup can’t be restored: ${check.problem}`);
  const doc = (await findBackup(o.backupId))!;
  const runId = await startRun({ kind: 'restore', name: `Restore ${doc.name}`, trigger: 'cli', backupId: o.backupId });
  const result = await withLock(runId, 'restore', `Restore ${doc.name}`, () => performRestore(runId, { ...o, trigger: 'cli' }));
  if (!result.ok) {
    await finishRun(runId, { status: 'failed', summary: 'Not started: busy', errorSummary: 'Busy' });
    throw new Error('Another maintenance job is running. Try again when it has finished.');
  }
  return { runId, ...result.value };
};
