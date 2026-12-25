# Database maintenance: clean-up and backups

Admins clean up stale data and back up and restore the MongoDB database from **Account → Store admin → Database
maintenance** (`/admin/database`). The page has two tabs, **Data clean-up** and **Database backup**. The same work can be
done from the command line. Customers and sellers have no access: every endpoint checks for the admin role on the
server.

> **Development and staging only.** Destructive clean-ups, deleting backups and restores must be tried on a
> development or staging database with test data. In production a restore has to be switched on on purpose
> (`DATABASE_RESTORE_ENABLED=true`). It also needs the admin's password and always backs up the current data first.
> The command line needs `--production` for anything destructive there.

## Overview cards

| Card                  | Shows                                                                     |
| --------------------- | ------------------------------------------------------------------------- |
| Last good backup      | The newest completed backup, and whether it is verified                   |
| Backups kept          | The number of backups, the storage they use, free disk space (local)      |
| Next scheduled backup | When the next schedule runs, and how many schedules are on                |
| Last clean-up         | The most recent clean-up run and how it went                              |
| Failed jobs           | Backups, clean-ups, verifications and restores that failed in 30 days     |

Banners show maintenance mode, a job that is running, and configuration problems: no encryption key, no storage
available, restores switched off, or low disk space.

## Data clean-up

Every task starts with a **preview** that only counts. It deletes nothing and is saved in the history. Running a task
by hand needs a finished preview of the same task that is at most 30 minutes old, plus a confirmation. The deletion
then applies the same rules again, batch by batch (500 at a time), so something that changed after the preview isn't
removed by mistake.

| Task                       | Removes                                                                                   | Kept on purpose                                       | Retention       | Automatic          |
| -------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------- | ------------------ |
| Expired sessions           | Refresh-token sessions past their expiry                                                  | Live sessions                                         | —               | daily, on          |
| Expired tokens and codes   | Expired password-reset links, email codes, 2-step challenges, unfinished sign-ups, unknown-sign-in links | Anything still valid                     | —               | daily, on          |
| Old read notifications     | Notifications read longer ago than the retention period                                   | Unread ones; order, payment, security and data-export notices | 30–3650 days (90) | weekly, on   |
| Orphaned wishlist entries  | Wishlist entries for deleted products; wishlists of deleted accounts                      | Everything else                                       | —               | weekly, off        |
| Orphaned cart items        | Cart lines for deleted products; carts of deleted accounts                                | Everything else                                       | —               | weekly, off        |
| Abandoned photo uploads    | Files in the local upload folder that no record mentions and that are older than the retention period | Any file mentioned anywhere in the database | 1–365 days (7) | daily, off       |
| Expired coupons            | **Report only**: coupons that expired long ago                                            | Everything (it never deletes)                         | 30–3650 days (180) | —               |

Never cleaned up: orders, payments, refunds, invoices, reviews, products, users, campaigns, coupons and audit logs. The
audit log keeps its own retention (`AUDIT_LOG_RETENTION_DAYS`, docs/AUDIT_LOG.md). Many of these collections also have
MongoDB TTL indexes, so the expired-records tasks are a safety net that also reports what TTL hasn't removed yet.

**Configure** a task to switch it on or off, let it run by itself (daily or weekly), or change its retention within the
limits shown. The server enforces those limits. Automatic runs use the same rules, take the same lock and are recorded
like manual ones. **History** lists previews and runs with their reports: what was checked, removed, kept and why, a few
sample ids, risks and errors.

## Backups

### Backup method

Backups are written by the API itself, through the MongoDB driver. `mongodump` isn't needed, which matters because
Render and similar hosts don't provide it. For each application collection (everything except `system.*`, staging
collections and maintenance's own four collections) the backup stores:

- its options and indexes;
- every document as canonical Extended JSON, so ObjectIds, dates, decimals and binary data come back exactly.

On a replica set (Atlas), all collections are read in one **snapshot session**, which gives one consistent moment in
time. Elsewhere they are read one after another, and the backup records `best-effort` consistency.

### Backup format (`.ssbak`)

```
"SSBK" | version (1) | flags (bit 0: encrypted) | IV (12 bytes, if encrypted)
gzip( #header line, then per collection: #collection line + one EJSON line per document, then #end line )
  → AES-256-GCM when BACKUP_ENCRYPTION_KEY is set
GCM authentication tag (16 bytes, if encrypted)
```

The file is written and read as a stream, so a large database never has to fit in memory. A SHA-256 checksum of the
whole file is recorded. A file that was cut off has no `#end` line and fails verification.

### Encryption

Set `BACKUP_ENCRYPTION_KEY` to 32 random bytes (64 hex characters, or base64). A key of any other length is refused,
never ignored.

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Keep a copy of the key outside the server**, for example in a password manager. Without it, encrypted backups can't
be read or restored. A new key can't read old backups, so keep old keys as long as their backups.

### Storage

| Destination  | Where                                                                                     | Notes                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `local`      | `BACKUP_DIR` (default `backend/backups/`, git-ignored), folder mode 0700                  | Refused inside the upload folder, `src/` or the frontend. Needs a persistent disk in production.              |
| `cloudinary` | Private **raw** files in `BACKUP_CLOUDINARY_FOLDER`, downloaded through signed, short-lived URLs | Needs the encryption key. The plan limits raw file size (10 MB on the free plan).                     |

Storage locations are never sent to the browser: the page shows a label such as "Server disk" or "Cloudinary
(private)". Backups are named by server-made ids (`bk_YYYYMMDD_HHMMSS_xxxxxx`). No endpoint accepts a path or file name
from the client. A backup doesn't start when the disk would drop below `BACKUP_MIN_FREE_MB` (default 200 MB).

### Creating a backup

Click **Create backup** and choose one of two types:

- **Full** (recommended): every collection.
- **Chosen collections**: only the collections you pick. If it leaves out important collections (orders, users,
  products, coupons and others), the dialog warns that restoring it alone can leave records that point at data from
  another time.

The backup runs in the background; the list shows its progress, and only one heavy job runs at a time. Product photos
are not part of database backups; they live in Cloudinary (or the upload folder).

### Verification

Every backup is verified as soon as it is written, and again with **Verify again** or before any restore. The
verification reads the whole stored file back and checks six things:

| Check        | What it verifies                                                          |
| ------------ | ------------------------------------------------------------------------- |
| File exists  | The stored file can be found                                              |
| Size         | Its size matches the record                                               |
| Checksum     | Its SHA-256 matches the record                                            |
| Encryption   | It decrypts with the key and the GCM tag is valid                         |
| Archive      | It has a header and an end line                                           |
| Contents     | Every document parses, and the counts per collection match the end line and the record |

A backup that fails verification is marked **Verification failed** and can't be restored.

### Download, protect, delete

- **Download** streams the stored file, which is encrypted when a key is set. Each download is rate limited (20 per hour), recorded in
  the history and written to the audit log.
- **Protect**: retention never removes a protected backup, and it can't be deleted until it is unprotected.
- **Delete** removes the stored file and marks the record deleted. Refused for:
  - protected backups;
  - backups in use;
  - the newest verified backup.

## Schedules

Under **Schedules** in the backup tab you can add:

- **daily** backups at a time;
- **weekly** backups on a day and time;
- **monthly** backups on day 1–28 and a time.

Each schedule has its own IANA time zone (default Asia/Dhaka) and its own type, collections, destination and "keep the
last N" (defaults: 7 daily, 4 weekly, 6 monthly).

The scheduler checks every minute (`MAINTENANCE_SCHEDULER_INTERVAL_SECONDS`). It claims a due schedule atomically, so
with several servers only one of them runs it. Set `MAINTENANCE_SCHEDULER=off` on servers that shouldn't run schedules.

A failed scheduled backup is tried again `BACKUP_RETRY_LIMIT` times (default 2), `BACKUP_RETRY_MINUTES` apart (default
15), but never later than the next regular run. Admins get a notification when it finally fails. A schedule that was
missed while the server was down runs once when the server is back; missed runs don't pile up.

## Retention

**Retention** in the backup tab previews what would be removed and why, before anything is removed. The same rules run
automatically after each verified scheduled backup.

| Backup                         | Kept                                                         |
| ------------------------------ | ------------------------------------------------------------ |
| Protected                      | Always                                                       |
| The newest verified backup     | Always                                                       |
| Running, waiting or restoring  | Always                                                       |
| Scheduled                      | The latest *keep last* verified ones of each schedule        |
| Made before a restore          | `PRE_RESTORE_BACKUP_KEEP_DAYS` (default 14)                  |
| Failed verification            | 7 days, to look into                                         |
| Made by hand, CLI or imported  | Until deleted by hand                                        |

Retention never leaves zero verified backups behind. If a plan would do that, it removes nothing.

## Restore

A **Restore** button appears only for completed, verified backups, and only when restores are enabled. The dialog has
two steps:

1. It explains what changes:
   - the restored collections go back to the backup's time;
   - newer orders and changes in those collections are lost;
   - the site goes into maintenance mode;
   - sessions may end.

   The admin ticks "I understand".
2. The admin types the backup id. In production they also enter their password.

   "Back up the current data first" is on by default, and always on in production.

The server then restores the backup in six steps, holding the maintenance lock throughout:

1. **Verify** the backup again in full.
2. **Back up the current data** (a full backup, which must verify). This lets you undo the restore.
3. **Maintenance mode**: every server answers `503 MAINTENANCE_MODE` to changes (anything but GET), except
   `/admin/database` and token refresh. Shoppers can still browse.
4. **Stage**: each collection is loaded into `__restore_<run>_<name>` with its indexes, and its count is checked.
   Live data hasn't changed yet; any failure drops the staging collections and the restore stops safely.
5. **Swap**: each staging collection replaces the live one (`renameCollection` with `dropTarget`). Audit entries about
   restores are copied into the restored audit log first, so a restore can't remove its own record.
6. **Health check**: maintenance mode ends, and every restored collection is read back and counted.

If a step fails, the run records what happened and what to do. For example, after a failure during the swap: restore
the pre-restore backup named in the message. Admins are notified either way, and the restore history at the bottom of
the backup tab lists every restore. Collections created after the backup are left alone, and maintenance's own
collections (backups, history, schedules, state) are never replaced.

If the server stops mid-restore, the next start ends maintenance mode, drops leftover staging collections, marks the
run failed and sets the backup back to its previous status.

## Command line

```sh
cd backend
npm run db:maintenance -- status
npm run db:maintenance -- cleanup list
npm run db:maintenance -- cleanup preview old_read_notifications
npm run db:maintenance -- cleanup run old_read_notifications --yes            # + --production in production
npm run db:maintenance -- backup list
npm run db:maintenance -- backup create --name "Before upgrade"
npm run db:maintenance -- backup create --collections products,categories,brands
npm run db:maintenance -- backup verify bk_20260101_020000_ab12cd
npm run db:maintenance -- backup import ./bk_20260101_020000_ab12cd.ssbak     # copied in, then verified
npm run db:maintenance -- restore bk_20260101_020000_ab12cd --yes --confirm bk_20260101_020000_ab12cd
npm run db:maintenance -- retention preview
npm run db:maintenance -- retention apply --yes
```

The command line uses the same services, lock, safeguards and history as the page:

- runs in the foreground;
- exits 0 on success, 1 on failure, 2 on wrong usage;
- never prints connection strings, keys or storage paths;
- works with restores switched off for the page (`DATABASE_RESTORE_ENABLED` only governs the page), but needs
  `--production` in production.

## API

All endpoints are under `/api/v1/admin/database` and require an admin. Heavy work answers `202` with a run;
`GET /runs/:id` follows it.

| Method | Path                         | Does                                              |
| ------ | ---------------------------- | ------------------------------------------------- |
| GET    | `/overview`                  | The cards and configuration                       |
| GET    | `/runs`, `/runs/:id`         | Job history; one job (poll while running)         |
| GET    | `/cleanup/tasks`             | Tasks with settings, last preview and last run    |
| POST   | `/cleanup/preview`           | `{ taskId }`: start a preview                     |
| POST   | `/cleanup/execute`           | `{ taskId, previewRunId, confirm: true }`         |
| GET    | `/cleanup/history`           | Previews and clean-ups (`?taskId=`)               |
| GET    | `/cleanup/settings`          | All task settings                                 |
| PATCH  | `/cleanup/settings`          | `{ tasks: { id: { enabled, autoRun, retentionDays } } }` |
| GET    | `/collections`               | Collections for a selective backup                |
| GET    | `/backups`                   | Filter `status, type, trigger, from, to`; sort `createdAt, sizeBytes, name`; pages |
| POST   | `/backups`                   | `{ type, collections?, name?, destination? }`     |
| GET    | `/backups/:id`               | One backup                                        |
| PATCH  | `/backups/:id`               | `{ protected?, name? }`                           |
| POST   | `/backups/:id/verify`        | Verify again                                      |
| GET    | `/backups/:id/download`      | The file                                          |
| DELETE | `/backups/:id`               | Delete (with the safeguards above)                |
| POST   | `/backups/:id/restore`       | `{ confirm: true, confirmText: id, password?, preRestoreBackup? }` |
| GET    | `/restores/history`          | Restores                                          |
| GET    | `/retention/preview`         | What retention would remove                       |
| POST   | `/retention/apply`           | `{ confirm: true }`: apply it                     |
| GET    | `/schedules`                 | Schedules and the time zones offered              |
| POST   | `/schedules`                 | Create                                            |
| PATCH  | `/schedules/:id`             | Change                                            |
| DELETE | `/schedules/:id`             | Delete (its backups are kept)                     |

The API can return these errors:

| Code                          | Status | Meaning                                                            |
| ----------------------------- | ------ | ------------------------------------------------------------------ |
| `MAINTENANCE_BUSY`            | 409    | Another job holds the lock                                         |
| `PREVIEW_REQUIRED`            | 409    | The preview is missing or older than 30 minutes                    |
| `TASK_REPORT_ONLY`            | 409    | The task only reports and can't be run                             |
| `TASK_DISABLED`               | 409    | The task is switched off                                           |
| `BACKUP_NOT_FOUND`            | 404    | No backup with that id                                             |
| `BACKUP_NOT_RESTORABLE`       | 409    | The backup isn't completed and verified                            |
| `BACKUP_PROTECTED`            | 409    | The backup is protected and can't be deleted                       |
| `BACKUP_FILE_MISSING`         | 410    | The stored file is gone                                            |
| `BACKUP_STORAGE_UNAVAILABLE`  | 503    | The storage destination can't be used                              |
| `INSUFFICIENT_STORAGE`        | 507    | Not enough free disk space                                         |
| `RESTORE_DISABLED`            | 403    | Restores are switched off on this server                           |
| `RESTORE_CONFIRMATION_FAILED` | 400    | The typed id doesn't match, or the password is wrong          |
| `MAINTENANCE_MODE`            | 503    | A restore is running; changes are refused                          |

Rate limits apply per admin:

| Limit                                                     | Allowed           |
| --------------------------------------------------------- | ----------------- |
| Previews, settings, schedules, verify, protect and delete | 120 per 15 minutes |
| Backups, clean-ups and retention started                  | 20 per hour       |
| Restores (wrong passwords count)                          | 5 per hour        |
| Downloads                                                 | 20 per hour       |

## Audit log

The following actions are written to the audit log:

- `database.backup_created`, `backup_verified`, `backup_downloaded`, `backup_updated`, `backup_deleted`;
- `restore_started`, `restore_completed`, `restore_failed`;
- `cleanup_previewed`, `cleanup_executed`, `settings_updated`;
- `schedule_created`, `schedule_updated`, `schedule_deleted`;
- `retention_applied`.

Each entry records the actor, the run and the counts; never paths, keys or document contents.

## Environment variables

| Variable                                | Default                | Meaning                                                    |
| --------------------------------------- | ---------------------- | ---------------------------------------------------------- |
| `BACKUP_ENCRYPTION_KEY`                 | (none: not encrypted)  | 32 bytes, hex or base64                                    |
| `BACKUP_DESTINATION`                    | `local`                | `local` or `cloudinary`                                    |
| `BACKUP_DIR`                            | `backups`              | Local folder (relative to `backend/` or absolute)          |
| `BACKUP_CLOUDINARY_FOLDER`              | `shopsphere-backups`   | Cloudinary folder for raw files                            |
| `BACKUP_MIN_FREE_MB`                    | `200`                  | Free disk space that must remain                           |
| `BACKUP_RETRY_LIMIT` / `BACKUP_RETRY_MINUTES` | `2` / `15`       | Retries after a scheduled backup failed                    |
| `PRE_RESTORE_BACKUP_KEEP_DAYS`          | `14`                   | Kept days of backups made before a restore                 |
| `DATABASE_RESTORE_ENABLED`              | `true`, `false` in production | Restores from the page                              |
| `MAINTENANCE_SCHEDULER`                 | `on`                   | `off`: this server runs no schedules or automatic clean-ups |
| `MAINTENANCE_SCHEDULER_INTERVAL_SECONDS`| `60`                   | How often the scheduler checks                             |
| `MAINTENANCE_LOCK_MINUTES`              | `30`                   | A silent job loses the lock after this                     |
| `MAINTENANCE_WRITE_RATE_LIMIT`, `MAINTENANCE_JOB_RATE_LIMIT`, `DATABASE_RESTORE_RATE_LIMIT`, `BACKUP_DOWNLOAD_RATE_LIMIT` | 120, 20, 5, 20 | Rate limits |

## Deployment

- **Render free plan** (no persistent disk): local backups would vanish on the next deploy. `render.yaml` sets
  `BACKUP_DESTINATION=cloudinary`. Enter `BACKUP_ENCRYPTION_KEY` in the dashboard and keep a copy elsewhere. Restores
  are off in production (`DATABASE_RESTORE_ENABLED=false`) until you set the variable to `true` on purpose.
- **Render Disk** or a VPS: mount a disk (e.g. `/var/data`), then set `BACKUP_DESTINATION=local` and
  `BACKUP_DIR=/var/data/backups`.
- **Atlas** also has its own snapshots on paid tiers. These backups add application-level copies you control,
  including on the free tier.
- Copy important backups off the server as well (download, or `backup import` on another machine) for disaster
  recovery.

## Database collections

The feature adds four collections:

- **`databasebackups`**: one per backup (status, checksum, size, counts, verification, storage key that is never sent
  to the browser, protection).
- **`maintenanceruns`**: every job (kind, trigger, who, status, progress, report, timings).
- **`backupschedules`**.
- **`maintenancestates`**: the lock, maintenance mode, and the clean-up settings.

None of them is included in backups or replaced by restores.

## Limitations

- Database backups don't include photo files (Cloudinary or the upload folder), and Cloudinary photos that nothing
  uses aren't cleaned up.
- Cloudinary raw uploads are limited by the plan's file size. For bigger databases, use local storage on a persistent
  disk.
- Without a replica set, a backup isn't one point in time (it's marked `best-effort`).
- A restore replaces whole collections. It can't restore single documents or merge data.
- Only one heavy job runs at a time, across all servers.
