// Database maintenance (docs/DATABASE_MAINTENANCE.md): admin-only access, clean-up previews and their safeguards,
// encrypted backups and their verification, download, protection, deletion rules, schedules, retention, restore with
// its confirmations, maintenance mode, and the audit log.
//
//   npm test
//
// In-memory MongoDB (not a replica set, so backups are "best-effort"), backups in a temporary folder. Nothing here
// touches a real database.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const MANY = '100000';
const BACKUP_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'ss-backups-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  CLIENT_URL: 'https://shop.example.com',
  LOGIN_RATE_LIMIT: MANY,
  LOGIN_GUESS_DAILY_LIMIT: MANY,
  MAINTENANCE_WRITE_RATE_LIMIT: MANY,
  MAINTENANCE_JOB_RATE_LIMIT: MANY,
  DATABASE_RESTORE_RATE_LIMIT: MANY,
  BACKUP_DOWNLOAD_RATE_LIMIT: MANY,
  BACKUP_DIR,
  BACKUP_DESTINATION: 'local',
  BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
  BACKUP_MIN_FREE_MB: '0',
  MAINTENANCE_SCHEDULER: 'off',
});
for (const name of ['JWT_SECRET', 'RATE_LIMIT_STORE', 'DATABASE_RESTORE_ENABLED']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { default: DatabaseBackup } = await import('../src/models/DatabaseBackup.ts');
const { default: MaintenanceRun } = await import('../src/models/MaintenanceRun.ts');
const { default: MaintenanceState } = await import('../src/models/MaintenanceState.ts');
const { default: BackupSchedule } = await import('../src/models/BackupSchedule.ts');
const { nextRunAfter } = await import('../src/services/maintenance/scheduleTime.ts');

const PASSWORD = 'Secret123';
type Who = 'admin' | 'customer' | 'seller';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;

type Method = 'get' | 'post' | 'patch' | 'delete';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};
const ok = async (method: Method, url: string, body?: object) => {
  const res = await call(method, url, 'admin', body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** The audit entry of a request, which is written in the background after the reply. */
const audited = async (action: string) => {
  for (let i = 0; i < 100; i += 1) {
    if (await AuditLog.exists({ action })) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
};

/** Follows a background run until it ends. */
const waitRun = async (runId: string) => {
  for (let i = 0; i < 200; i += 1) {
    const { run } = await ok('get', `/admin/database/runs/${runId}`);
    if (run.status !== 'running') return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Run ${runId} never finished`);
};
/** Waits until the backup is no longer pending or running. */
const waitBackup = async (backupId: string) => {
  for (let i = 0; i < 200; i += 1) {
    const { backup } = await ok('get', `/admin/database/backups/${backupId}`);
    if (!['pending', 'running', 'restoring'].includes(backup.status)) return backup;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Backup ${backupId} never finished`);
};
/** Waits for the maintenance lock to be free (a job finishes its bookkeeping after its run). */
const idle = async () => {
  for (let i = 0; i < 200; i += 1) {
    if (!(await MaintenanceState.exists({ _id: 'lock', expiresAt: { $gt: new Date() } }))) return;
    await new Promise((r) => setTimeout(r, 25));
  }
};
const createBackup = async (body: object = { type: 'full' }) => {
  const res = await call('post', '/admin/database/backups', 'admin', body);
  assert.equal(res.status, 202, JSON.stringify(res.body));
  const backup = await waitBackup(res.body.backup.id);
  await idle();
  return backup;
};

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, RefreshToken, Notification, AuditLog, DatabaseBackup, MaintenanceRun, MaintenanceState, BackupSchedule].map((m) => (m as mongoose.Model<unknown>).init()));
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Admin User', role: 'admin' },
    customer: { name: 'Rahim Customer' },
    seller: { name: 'Gazi Seller', phone: '01711111111', role: 'seller', seller: { shopName: 'Gadgets', slug: 'gadgets', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
  };
  for (const who of Object.keys(people) as Who[]) {
    const user = await User.create({ email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...people[who] });
    ids[who] = user._id;
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});
after(async () => {
  await idle();
  await mongoose.disconnect();
  await mongo.stop();
  await fs.rm(BACKUP_DIR, { recursive: true, force: true });
});
beforeEach(async () => {
  await idle();
  await MaintenanceState.updateOne({ _id: 'mode' }, { $set: { on: false } });
});

// ---------- Access ----------

describe('access', () => {
  it('only admins reach any maintenance endpoint', async () => {
    for (const url of ['/admin/database/overview', '/admin/database/backups', '/admin/database/cleanup/tasks', '/admin/database/schedules']) {
      assert.equal((await call('get', url)).status, 401, url);
      assert.equal((await call('get', url, 'customer')).status, 403, url);
      assert.equal((await call('get', url, 'seller')).status, 403, url);
      assert.equal((await call('get', url, 'admin')).status, 200, url);
    }
    assert.equal((await call('post', '/admin/database/backups', 'seller', { type: 'full' })).status, 403);
    assert.equal((await call('post', '/admin/database/backups/bk_20260101_000000_abcdef/restore', 'customer', { confirm: true, confirmText: 'x' })).status, 403);
  });

  it('a backup is only ever named by its id, never a path', async () => {
    for (const id of ['..%2F..%2Fetc%2Fpasswd', 'bk_..', 'C%3A%5Cwindows', 'bk_20260101_000000_ABCDEF']) {
      const res = await call('get', `/admin/database/backups/${id}/download`, 'admin');
      assert.equal(res.status, 404, id);
      assert.equal(res.body.code, 'BACKUP_NOT_FOUND');
    }
  });

  it('the overview never shows where backups are stored on disk', async () => {
    const res = await ok('get', '/admin/database/overview');
    assert.equal(JSON.stringify(res).includes(BACKUP_DIR), false);
    assert.equal(res.overview.config.encryption, true);
    assert.deepEqual(res.overview.config.destinations, ['local']);
  });
});

// ---------- Clean-up ----------

describe('clean-up', () => {
  const session = (expiresAt: Date) => ({
    user: ids.customer,
    tokenHash: crypto.randomBytes(16).toString('hex'),
    family: crypto.randomUUID(),
    persistent: false,
    sessionStartedAt: new Date(),
    expiresAt,
    createdAt: new Date(),
  });

  it('a preview counts and deletes nothing; a run needs that preview and removes only what it counted', async () => {
    await RefreshToken.collection.deleteMany({ user: ids.customer, expiresAt: { $lt: new Date() } });
    await RefreshToken.collection.insertMany([session(new Date(Date.now() - 86_400_000)), session(new Date(Date.now() - 3_600_000)), session(new Date(Date.now() + 86_400_000))]);
    const before = await RefreshToken.countDocuments();

    // Without a preview: refused.
    const blind = await call('post', '/admin/database/cleanup/execute', 'admin', { taskId: 'expired_sessions', previewRunId: new mongoose.Types.ObjectId().toString(), confirm: true });
    assert.equal(blind.status, 409);

    const started = await ok('post', '/admin/database/cleanup/preview', { taskId: 'expired_sessions' });
    const preview = await waitRun(started.run.id);
    assert.equal(preview.status, 'completed');
    assert.ok(preview.report.eligible >= 2);
    assert.equal(await RefreshToken.countDocuments(), before, 'a preview deletes nothing');
    await idle();

    const run = await ok('post', '/admin/database/cleanup/execute', { taskId: 'expired_sessions', previewRunId: preview.id, confirm: true });
    const done = await waitRun(run.run.id);
    assert.equal(done.status, 'completed');
    assert.equal(await RefreshToken.countDocuments({ expiresAt: { $lt: new Date() } }), 0);
    assert.ok((await RefreshToken.countDocuments({ expiresAt: { $gt: new Date() } })) >= 1, 'live sessions stay');
    assert.ok(await AuditLog.exists({ action: 'database.cleanup_executed' }));
  });

  it('old read notifications go; unread, order, payment and security ones stay', async () => {
    await Notification.collection.deleteMany({});
    const old = new Date(Date.now() - 400 * 86_400_000);
    const base = { user: ids.customer, title: 'Hello', message: 'Hi', deletedAt: null, createdAt: old, updatedAt: old };
    await Notification.collection.insertMany([
      { ...base, key: 'a', type: 'system_update', category: 'system', readAt: old },
      { ...base, key: 'b', type: 'system_update', category: 'system', readAt: null },
      { ...base, key: 'c', type: 'order_update', category: 'orders', readAt: old },
      { ...base, key: 'd', type: 'security_alert', category: 'account', readAt: old },
    ]);
    const preview = await waitRun((await ok('post', '/admin/database/cleanup/preview', { taskId: 'old_read_notifications' })).run.id);
    assert.equal(preview.report.eligible, 1);
    await idle();
    await waitRun((await ok('post', '/admin/database/cleanup/execute', { taskId: 'old_read_notifications', previewRunId: preview.id, confirm: true })).run.id);
    assert.deepEqual((await Notification.find().select('key').lean()).map((n) => n.key).sort(), ['b', 'c', 'd']);
  });

  it('report-only tasks never run, and retention stays within its limits', async () => {
    const preview = await waitRun((await ok('post', '/admin/database/cleanup/preview', { taskId: 'expired_promotions' })).run.id);
    await idle();
    const res = await call('post', '/admin/database/cleanup/execute', 'admin', { taskId: 'expired_promotions', previewRunId: preview.id, confirm: true });
    assert.equal(res.status, 409);

    assert.equal((await call('patch', '/admin/database/cleanup/settings', 'admin', { tasks: { old_read_notifications: { retentionDays: 5 } } })).status, 400);
    const saved = await ok('patch', '/admin/database/cleanup/settings', { tasks: { old_read_notifications: { retentionDays: 120 } } });
    assert.equal(saved.settings.old_read_notifications.retentionDays, 120);
  });
});

// ---------- Backups ----------

describe('backups', () => {
  it('a full backup is written encrypted, verified, and lists its collections', async () => {
    const backup = await createBackup({ type: 'full', name: 'First' });
    assert.equal(backup.status, 'completed');
    assert.equal(backup.verified, true);
    assert.equal(backup.encrypted, true);
    assert.ok(backup.verification.checks.every((c: { ok: boolean }) => c.ok));
    const names = backup.collections.map((c: { name: string }) => c.name);
    assert.ok(names.includes('users'));
    assert.equal(names.includes('databasebackups'), false, 'maintenance collections are never backed up');

    const files = (await fs.readdir(BACKUP_DIR)).filter((f) => f.endsWith('.ssbak'));
    assert.ok(files.includes(`${backup.id}.ssbak`));
    const bytes = await fs.readFile(path.join(BACKUP_DIR, `${backup.id}.ssbak`));
    assert.equal(bytes.subarray(0, 4).toString(), 'SSBK');
    assert.equal(bytes.includes(Buffer.from('customer@example.com')), false, 'no readable customer data in the file');
    assert.ok(await AuditLog.exists({ action: 'database.backup_created' }));
  });

  it('a selective backup holds only the chosen collections', async () => {
    const backup = await createBackup({ type: 'selective', collections: ['users'] });
    assert.deepEqual(backup.selected, ['users']);
    assert.deepEqual(backup.collections.map((c: { name: string }) => c.name), ['users']);
    assert.equal((await call('post', '/admin/database/backups', 'admin', { type: 'selective', collections: [] })).status, 400);
    assert.equal((await call('post', '/admin/database/backups', 'admin', { type: 'selective', collections: ['system.users'] })).status, 400);
  });

  it('downloads come as an attachment and are recorded', async () => {
    const backup = await createBackup();
    const res = await call('get', `/admin/database/backups/${backup.id}/download`, 'admin').buffer(true);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /attachment; filename="shopsphere-bk_/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(await AuditLog.exists({ action: 'database.backup_downloaded', resourceId: backup.id }));
  });

  it('a changed file fails verification and can’t be restored', async () => {
    const backup = await createBackup();
    const file = path.join(BACKUP_DIR, `${backup.id}.ssbak`);
    const bytes = await fs.readFile(file);
    bytes[bytes.length - 40] ^= 0xff;
    await fs.writeFile(file, bytes);
    const run = await waitRun((await ok('post', `/admin/database/backups/${backup.id}/verify`)).run.id);
    assert.equal(run.status, 'failed');
    const after = await waitBackup(backup.id);
    assert.equal(after.verified, false);
    assert.equal(after.status, 'verification_failed');
    await idle();
    const restore = await call('post', `/admin/database/backups/${backup.id}/restore`, 'admin', { confirm: true, confirmText: backup.id });
    assert.equal(restore.status, 409);
  });

  it('protected backups and the newest verified backup can’t be deleted', async () => {
    const older = await createBackup();
    const newest = await createBackup();
    assert.equal((await call('delete', `/admin/database/backups/${newest.id}`, 'admin')).status, 409);

    await ok('patch', `/admin/database/backups/${older.id}`, { protected: true });
    const refused = await call('delete', `/admin/database/backups/${older.id}`, 'admin');
    assert.equal(refused.status, 409);
    await ok('patch', `/admin/database/backups/${older.id}`, { protected: false });
    await ok('delete', `/admin/database/backups/${older.id}`);
    await assert.rejects(fs.access(path.join(BACKUP_DIR, `${older.id}.ssbak`)));
    assert.ok(await AuditLog.exists({ action: 'database.backup_deleted', resourceId: older.id }));
  });

  it('lists filter, sort and page', async () => {
    const all = await ok('get', '/admin/database/backups?limit=2&sort=createdAt&sortOrder=desc');
    assert.ok(all.backups.length <= 2);
    assert.ok(all.total >= all.backups.length);
    const selective = await ok('get', '/admin/database/backups?type=selective');
    assert.ok(selective.backups.every((b: { type: string }) => b.type === 'selective'));
    assert.equal((await call('get', '/admin/database/backups?sort=storageKey', 'admin')).status, 400);
  });
});

// ---------- Restore ----------

describe('restore', () => {
  it('needs the typed id, backs up first, and brings the data back', async () => {
    const before = await User.countDocuments();
    const backup = await createBackup();

    await User.create({ email: 'later@example.com', password: PASSWORD, name: 'Signed Up Later', isEmailVerified: true });
    assert.equal(await User.countDocuments(), before + 1);

    const wrong = await call('post', `/admin/database/backups/${backup.id}/restore`, 'admin', { confirm: true, confirmText: 'bk_wrong' });
    assert.equal(wrong.status, 400);
    assert.equal((await call('post', `/admin/database/backups/${backup.id}/restore`, 'admin', { confirmText: backup.id })).status, 400, 'confirm: true is required');

    const res = await ok('post', `/admin/database/backups/${backup.id}/restore`, { confirm: true, confirmText: backup.id, preRestoreBackup: true });
    const run = await waitRun(res.run.id);
    assert.equal(run.status, 'completed', run.errorSummary ?? run.summary);
    await idle();

    assert.equal(await User.countDocuments(), before, 'the account made after the backup is gone');
    assert.equal(await User.exists({ email: 'later@example.com' }), null);
    assert.ok(await DatabaseBackup.exists({ trigger: 'pre_restore', status: 'completed', verified: true }), 'a backup of the data before the restore exists');
    assert.equal((await MaintenanceState.findById('mode').lean())?.on ?? false, false, 'maintenance mode is off again');
    assert.equal((await mongoose.connection.db!.listCollections({ name: /^__restore_/ }).toArray()).length, 0, 'no staging collections left');
    for (const action of ['database.restore_started', 'database.restore_completed']) assert.ok(await audited(action), action);
  });

  it('is switched off by DATABASE_RESTORE_ENABLED=false', async () => {
    const backup = await createBackup();
    process.env.DATABASE_RESTORE_ENABLED = 'false';
    try {
      const res = await call('post', `/admin/database/backups/${backup.id}/restore`, 'admin', { confirm: true, confirmText: backup.id });
      assert.equal(res.status, 403);
    } finally {
      delete process.env.DATABASE_RESTORE_ENABLED;
    }
  });
});

// ---------- Maintenance mode ----------

describe('maintenance mode', () => {
  it('refuses changes elsewhere but lets admins reach maintenance', async () => {
    await MaintenanceState.updateOne({ _id: 'mode' }, { $set: { on: true, reason: 'test' } }, { upsert: true });
    // The middleware caches the mode for a few seconds.
    await new Promise((r) => setTimeout(r, 3100));
    try {
      const blocked = await call('post', '/cart/prices', undefined, { items: [] });
      assert.equal(blocked.status, 503);
      assert.equal(blocked.body.code, 'MAINTENANCE_MODE');
      assert.equal((await call('get', '/admin/database/backups', 'admin')).status, 200, 'reading still works');
      assert.equal((await call('get', '/admin/database/overview', 'admin')).status, 200);
      assert.equal((await call('patch', '/admin/database/cleanup/settings', 'admin', { tasks: { expired_sessions: { enabled: true } } })).status, 200);
    } finally {
      await MaintenanceState.updateOne({ _id: 'mode' }, { $set: { on: false } });
      await new Promise((r) => setTimeout(r, 3100));
    }
  });
});

// ---------- Schedules and retention ----------

describe('schedules and retention', () => {
  const SCHEDULE = { name: 'Nightly', enabled: true, frequency: 'daily', time: '02:00', timezone: 'Asia/Dhaka', type: 'full', destination: 'local', keepLast: 2 };

  it('a schedule gets its next run in its own time zone', async () => {
    const { schedule } = await ok('post', '/admin/database/schedules', SCHEDULE);
    const next = new Date(schedule.nextRunAt);
    assert.ok(next.getTime() > Date.now());
    // 02:00 in Dhaka (UTC+6) is 20:00 UTC.
    assert.equal(next.getUTCHours(), 20);
    assert.equal(next.getUTCMinutes(), 0);
    assert.ok(await audited('database.schedule_created'));

    assert.equal((await call('post', '/admin/database/schedules', 'admin', { ...SCHEDULE, timezone: 'Mars/Olympus' })).status, 400);
    assert.equal((await call('post', '/admin/database/schedules', 'admin', { ...SCHEDULE, frequency: 'weekly' })).status, 400, 'weekly needs a day');
    assert.equal((await call('post', '/admin/database/schedules', 'admin', { ...SCHEDULE, frequency: 'monthly', dayOfMonth: 31 })).status, 400);
  });

  it('next run times step over days, weeks and months correctly', () => {
    const from = new Date('2026-03-10T21:00:00Z'); // 03:00 on 11 March in Dhaka
    assert.equal(nextRunAfter({ frequency: 'daily', time: '02:00', timezone: 'Asia/Dhaka' }, from)!.toISOString(), '2026-03-11T20:00:00.000Z');
    const weekly = nextRunAfter({ frequency: 'weekly', time: '02:00', timezone: 'Asia/Dhaka', dayOfWeek: 0 }, from)!;
    assert.equal(weekly.toISOString(), '2026-03-14T20:00:00.000Z'); // Sunday 15 March, 02:00 Dhaka
    const monthly = nextRunAfter({ frequency: 'monthly', time: '02:00', timezone: 'Asia/Dhaka', dayOfMonth: 1 }, from)!;
    assert.equal(monthly.toISOString(), '2026-03-31T20:00:00.000Z'); // 1 April, 02:00 Dhaka
  });

  it('retention keeps the latest of each schedule, protected ones and the newest verified backup', async () => {
    const { schedule } = await ok('post', '/admin/database/schedules', { ...SCHEDULE, name: 'Keep two', keepLast: 2 });
    const made: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const backup = await createBackup();
      // Past Mongoose, which ignores changes to the trigger. They are the newest backups, as right after a scheduled run.
      await DatabaseBackup.collection.updateOne({ backupId: backup.id }, { $set: { trigger: 'scheduled', schedule: new mongoose.Types.ObjectId(String(schedule.id)) } });
      made.push(backup.id);
    }
    await ok('patch', `/admin/database/backups/${made[0]}`, { protected: true });

    const { retention } = await ok('get', '/admin/database/retention/preview');
    const removed = retention.remove.map((r: { id: string }) => r.id);
    assert.deepEqual(removed, [made[1]], 'only the unprotected one beyond the latest two');
    assert.ok(retention.keep.some((k: { id: string }) => k.id === made[0]));

    const run = await waitRun((await ok('post', '/admin/database/retention/apply', { confirm: true })).run.id);
    assert.equal(run.status, 'completed');
    await idle();
    assert.equal((await DatabaseBackup.findOne({ backupId: made[1] }).lean())?.status, 'deleted');
    assert.equal((await DatabaseBackup.findOne({ backupId: made[0] }).lean())?.status, 'completed');
  });
});
