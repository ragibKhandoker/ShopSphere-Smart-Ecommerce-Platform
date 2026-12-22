// Database maintenance from the command line (docs/DATABASE_MAINTENANCE.md). The same services as the admin page,
// with the same lock, safeguards and history; runs in the foreground and exits non-zero on failure.
//
//   npm run db:maintenance -- status
//   npm run db:maintenance -- cleanup list
//   npm run db:maintenance -- cleanup preview <task>
//   npm run db:maintenance -- cleanup run <task> --yes
//   npm run db:maintenance -- backup list
//   npm run db:maintenance -- backup create [--name "Before upgrade"] [--collections products,orders] [--destination local|cloudinary]
//   npm run db:maintenance -- backup verify <backupId>
//   npm run db:maintenance -- backup import <file.ssbak>
//   npm run db:maintenance -- restore <backupId> --yes --confirm <backupId> [--no-pre-backup]
//   npm run db:maintenance -- retention preview
//   npm run db:maintenance -- retention apply --yes
//
// Never prints connection strings, keys or storage locations. In production, restore and clean-up also need
// --production, so they can't be run there by accident.
import 'dotenv/config';
import mongoose from 'mongoose';
import type { CleanupTaskId } from '@shopsphere/shared';
import { CLEANUP_TASK_IDS, maintenanceConfig } from '../config/databaseMaintenance.ts';
import connectDB from '../config/db.js';
import { BACKUP_DESTINATIONS } from '../models/DatabaseBackup.ts';
import {
  applyRetentionLocked,
  createBackupNow,
  importBackupFile,
  isBackupId,
  listBackups,
  maintenanceOverview,
  retentionPlan,
  verifyStored,
} from '../services/maintenance/backups.ts';
import { listTasks, runCleanupNow } from '../services/maintenance/cleanup.ts';
import { restoreNow } from '../services/maintenance/restore.ts';
import { finishRun, safeError, startRun, withLock } from '../services/maintenance/state.ts';
import DatabaseBackup from '../models/DatabaseBackup.ts';

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const optionValues = new Set(['name', 'collections', 'destination', 'confirm'].map((n) => option(n)).filter(Boolean));
const words = argv.filter((a) => !a.startsWith('--') && !optionValues.has(a));
const [command, sub, arg] = words;

const USAGE = `Usage: npm run db:maintenance -- <command>
  status                                   Overview: last backup, storage, schedules, maintenance mode
  cleanup list                             The clean-up tasks and their settings
  cleanup preview <task>                   Counts what a task would remove (deletes nothing)
  cleanup run <task> --yes                 Runs a task (add --production in production)
  backup list                              Recent backups
  backup create [--name N] [--collections a,b] [--destination local|cloudinary]
  backup verify <backupId>                 Reads a backup back in full and checks it
  backup import <file.ssbak>               Adds a backup file from this machine (it is verified first)
  restore <backupId> --yes --confirm <backupId> [--no-pre-backup] [--production]
  retention preview                        Which old backups the retention policy would remove
  retention apply --yes                    Removes them
Tasks: ${CLEANUP_TASK_IDS.join(', ')}`;

class UsageError extends Error {}

const mb = (bytes: number | null | undefined) => (bytes == null ? '—' : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const when = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '—');

const requireYes = (what: string) => {
  if (!flag('yes')) throw new UsageError(`${what} changes the database. Run it again with --yes to go ahead.`);
};
const requireProductionFlag = (what: string) => {
  if (maintenanceConfig().production && !flag('production')) {
    throw new UsageError(`This is the PRODUCTION environment. ${what} needs explicit authorisation: add --production once you are sure.`);
  }
};
const taskId = (value: string | undefined): CleanupTaskId => {
  if (!value || !(CLEANUP_TASK_IDS as readonly string[]).includes(value)) throw new UsageError(`Unknown task "${value ?? ''}".`);
  return value as CleanupTaskId;
};
const backupId = (value: string | undefined) => {
  if (!value || !isBackupId(value)) throw new UsageError(`"${value ?? ''}" is not a backup id (they look like bk_20260101_020000_ab12cd).`);
  return value;
};

const printReport = (r: { scanned: number; eligible: number; excluded: number; deleted: number; skipped: number; errors: string[]; targets: { label: string; eligible: number }[]; risks: string[] }) => {
  for (const t of r.targets) console.log(`  ${t.label}: ${t.eligible}`);
  console.log(`  Scanned ${r.scanned}, eligible ${r.eligible}, kept ${r.excluded}, deleted ${r.deleted}, skipped ${r.skipped}`);
  for (const risk of r.risks) console.log(`  Risk: ${risk}`);
  for (const e of r.errors) console.log(`  Error: ${e}`);
};

const run = async () => {
  switch (command) {
    case 'status': {
      const o = await maintenanceOverview();
      console.log(`Environment:            ${o.config.environment}${o.config.production ? ' (PRODUCTION)' : ''}`);
      console.log(`Maintenance mode:       ${o.maintenanceMode ? 'ON' : 'off'}`);
      console.log(`Busy:                   ${o.busy ? `${o.busy.name} (${o.busy.kind})` : 'no'}`);
      console.log(`Last good backup:       ${o.lastSuccessfulBackup ? `${o.lastSuccessfulBackup.name} — ${when(o.lastSuccessfulBackup.at)}` : 'none'}`);
      console.log(`Backups available:      ${o.availableBackups} (${mb(o.storageUsedBytes)})`);
      console.log(`Next scheduled backup:  ${when(o.nextScheduledBackup)}`);
      console.log(`Failed jobs (30 days):  ${o.failedJobs}`);
      console.log(`Destinations:           ${o.config.destinations.join(', ') || 'none'}; encryption ${o.config.encryption ? 'on' : 'OFF'}`);
      return;
    }
    case 'cleanup': {
      if (sub === 'list') {
        for (const t of await listTasks()) {
          console.log(`${t.id.padEnd(26)} ${t.settings.enabled ? 'on ' : 'off'} ${t.reportOnly ? 'report only' : t.settings.autoRun ? 'automatic' : 'by hand'}  ${t.policy}`);
        }
        return;
      }
      if (sub === 'preview') {
        const id = taskId(arg);
        const res = await runCleanupNow(id, false);
        console.log(`Preview of ${id} (run ${res.runId}, ${res.status}):`);
        printReport(res.report);
        if (res.status === 'failed') process.exitCode = 1;
        return;
      }
      if (sub === 'run') {
        const id = taskId(arg);
        requireYes(`Running ${id}`);
        requireProductionFlag(`Running ${id}`);
        const res = await runCleanupNow(id, true);
        console.log(`Clean-up ${id} (run ${res.runId}, ${res.status}):`);
        printReport(res.report);
        if (res.status !== 'completed') process.exitCode = 1;
        return;
      }
      break;
    }
    case 'backup': {
      if (sub === 'list') {
        const { backups, total } = await listBackups({ status: 'all', type: 'all', trigger: 'all', sort: 'createdAt', sortOrder: 'desc', page: 1, limit: 30 });
        for (const b of backups) {
          console.log(`${b.id}  ${b.status.padEnd(19)} ${b.verified ? 'verified' : '        '}  ${b.type.padEnd(9)} ${mb(b.sizeBytes).padStart(9)}  ${when(b.createdAt)}  ${b.name}`);
        }
        console.log(`${backups.length} of ${total} shown.`);
        return;
      }
      if (sub === 'create') {
        const collections = option('collections')?.split(',').map((c) => c.trim()).filter(Boolean);
        const destination = option('destination');
        if (destination && !(BACKUP_DESTINATIONS as readonly string[]).includes(destination)) throw new UsageError(`Unknown destination "${destination}".`);
        console.log(collections?.length ? `Backing up ${collections.length} collection(s)…` : 'Backing up the whole database…');
        const res = await createBackupNow({
          type: collections?.length ? 'selective' : 'full',
          collections,
          name: option('name'),
          destination: destination as (typeof BACKUP_DESTINATIONS)[number] | undefined,
          trigger: 'cli',
        });
        console.log(res.ok ? `Backup ${res.backupId} ${res.verified ? 'created and verified' : 'created but NOT verified'}.` : `Backup ${res.backupId} failed: ${res.error ?? 'unknown error'}`);
        if (!res.ok || !res.verified) process.exitCode = 1;
        return;
      }
      if (sub === 'verify') {
        const id = backupId(arg);
        if (!(await DatabaseBackup.exists({ backupId: id, status: { $ne: 'deleted' } }))) throw new UsageError(`No backup ${id}.`);
        const runId = await startRun({ kind: 'verify', name: `Verify ${id}`, trigger: 'cli', backupId: id });
        const v = await verifyStored(id);
        await DatabaseBackup.updateOne(
          { backupId: id, status: { $in: ['completed', 'verification_failed', 'restored'] } },
          [{ $set: { verified: v.ok, verification: v, status: { $cond: [{ $eq: ['$status', 'restored'] }, 'restored', v.ok ? 'completed' : 'verification_failed'] } } }],
          { updatePipeline: true },
        );
        await finishRun(runId, { status: v.ok ? 'completed' : 'failed', summary: v.ok ? 'Backup verified' : 'Verification failed' });
        for (const c of v.checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.detail}`);
        console.log(v.ok ? 'The backup is good.' : 'The backup failed verification and can’t be restored.');
        if (!v.ok) process.exitCode = 1;
        return;
      }
      if (sub === 'import') {
        if (!arg) throw new UsageError('Give the path of a .ssbak file.');
        const res = await importBackupFile(arg);
        console.log(`Imported as ${res.backupId}: ${res.verified ? 'verified' : 'FAILED verification'}.`);
        if (!res.verified) process.exitCode = 1;
        return;
      }
      break;
    }
    case 'restore': {
      const id = backupId(sub);
      requireYes(`Restoring ${id}`);
      if (option('confirm') !== id) throw new UsageError(`To restore, repeat the backup id: --confirm ${id}`);
      requireProductionFlag('A restore');
      const pre = !flag('no-pre-backup') || maintenanceConfig().production;
      console.log(`Restoring ${id}. The site goes into maintenance mode until it finishes.${pre ? ' A backup of the current data is taken first.' : ''}`);
      const res = await restoreNow({ backupId: id, userId: null, preRestoreBackup: pre });
      if (res.ok) console.log(`Restore finished.${res.preBackupId ? ` The data from before is in backup ${res.preBackupId}.` : ''}`);
      else {
        console.error(`Restore failed: ${res.error}`);
        process.exitCode = 1;
      }
      return;
    }
    case 'retention': {
      if (sub === 'preview') {
        const plan = await retentionPlan();
        for (const r of plan.remove) console.log(`  remove ${r.id}  ${when(r.createdAt)}  ${r.reason}`);
        for (const r of plan.keep) console.log(`  keep   ${r.id}  ${when(r.createdAt)}  ${r.reason}`);
        console.log(`${plan.remove.length} would be removed, freeing ${mb(plan.freedBytes)}.`);
        return;
      }
      if (sub === 'apply') {
        requireYes('Applying retention');
        requireProductionFlag('Applying retention');
        const holder = await startRun({ kind: 'retention_preview', name: 'Retention (command line)', trigger: 'cli' });
        const res = await withLock(holder, 'retention', 'Backup retention', () => applyRetentionLocked(null, 'cli', null));
        if (!res.ok) {
          await finishRun(holder, { status: 'failed', summary: 'Not started: busy', errorSummary: 'Busy' });
          throw new Error('Another maintenance job is running. Try again when it has finished.');
        }
        await finishRun(holder, { status: 'completed', summary: `Applied in run ${res.value.runId}` });
        console.log(`${res.value.report.remove.length} old backups removed, ${mb(res.value.report.freedBytes)} freed.`);
        return;
      }
      break;
    }
  }
  throw new UsageError('');
};

try {
  if (!command || flag('help')) throw new UsageError('');
  await connectDB();
  await run();
} catch (err) {
  if (err instanceof UsageError) {
    if (err.message) console.error(err.message);
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    console.error(safeError(err));
    process.exitCode = 1;
  }
} finally {
  await mongoose.disconnect();
}
