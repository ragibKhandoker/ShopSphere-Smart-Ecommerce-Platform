// Where backup files live (docs/DATABASE_MAINTENANCE.md, "Storage"):
//   local       BACKUP_DIR on this server (default backend/backups), owner-only permissions, never served by the app.
//   cloudinary  a private "raw" upload in the account already used for photos. Only encrypted backups go there, and
//               they can only be fetched with a signed, short-lived URL made on the server.
// Files are only ever named from a backup id (BACKUP_ID_RE); a client never supplies a path.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupDestination } from '@shopsphere/shared';
import { cloudinaryClient } from '../../config/cloudinary.ts';
import { ensureBackupDir, maintenanceConfig } from '../../config/databaseMaintenance.ts';
import { BACKUP_ID_RE } from '../../models/DatabaseBackup.ts';

export const FILE_EXTENSION = '.ssbak';

export class StorageError extends Error {
  readonly code: 'unavailable' | 'missing' | 'insufficient';
  constructor(message: string, code: 'unavailable' | 'missing' | 'insufficient' = 'unavailable') {
    super(message);
    this.code = code;
    this.name = 'StorageError';
  }
}

const checkedId = (backupId: string) => {
  if (!BACKUP_ID_RE.test(backupId)) throw new StorageError('Not a valid backup id');
  return backupId;
};

/** A path inside the backup folder (or its tmp folder), for this id only. Refuses anything that would leave it. */
const inside = (dir: string, name: string) => {
  const full = path.resolve(dir, name);
  if (path.dirname(full) !== path.resolve(dir)) throw new StorageError('Refused a path outside the backup folder');
  return full;
};

export const localFile = (backupId: string) => inside(ensureBackupDir(), `${checkedId(backupId)}${FILE_EXTENSION}`);
export const tempFile = (backupId: string, suffix = 'part') => inside(path.join(ensureBackupDir(), 'tmp'), `${checkedId(backupId)}.${suffix}`);

export const locationLabel = (destination: BackupDestination) => (destination === 'cloudinary' ? 'Cloudinary (private, encrypted)' : 'Server disk (backup folder)');

/** Free space where backups are written, or null when the system doesn't say. */
export const freeDiskBytes = async (): Promise<number | null> => {
  try {
    const stats = await fsp.statfs(ensureBackupDir());
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
};

interface CloudinaryRaw {
  uploader: {
    upload(file: string, options: Record<string, unknown>): Promise<{ public_id: string; bytes: number }>;
    destroy(publicId: string, options?: Record<string, unknown>): Promise<{ result?: string }>;
  };
  api: { resource(publicId: string, options: Record<string, unknown>): Promise<{ bytes: number }> };
  utils: { private_download_url(publicId: string, format: string, options: Record<string, unknown>): string };
}

const cloudinary = () => {
  const client = cloudinaryClient() as unknown as CloudinaryRaw | null;
  if (!client) throw new StorageError('Cloudinary is not configured');
  return client;
};

const RAW = { resource_type: 'raw', type: 'private' } as const;

/** Moves a finished temporary file to its destination. Returns the storage key (internal only). */
export const storeFile = async (destination: BackupDestination, backupId: string, tmp: string): Promise<string> => {
  if (destination === 'local') {
    const final = localFile(backupId);
    await fsp.rename(tmp, final);
    await fsp.chmod(final, 0o600).catch(() => {});
    return path.basename(final);
  }
  const cfg = maintenanceConfig();
  try {
    const res = await cloudinary().uploader.upload(tmp, { ...RAW, public_id: `${cfg.cloudinaryFolder}/${backupId}${FILE_EXTENSION}`, overwrite: false, unique_filename: false, use_filename: false });
    return res.public_id;
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
};

/**
 * A local file to read the backup from. For Cloudinary it is downloaded to the tmp folder first; call `done()`
 * when finished to remove that copy.
 */
export const openFile = async (destination: BackupDestination, backupId: string, storageKey: string): Promise<{ file: string; done: () => Promise<void> }> => {
  if (destination === 'local') {
    const file = localFile(backupId);
    if (path.basename(file) !== storageKey) throw new StorageError('The backup record doesn’t match its file', 'missing');
    try {
      await fsp.access(file, fs.constants.R_OK);
    } catch {
      throw new StorageError('The backup file is missing from the backup folder', 'missing');
    }
    return { file, done: async () => {} };
  }
  const url = cloudinary().utils.private_download_url(storageKey, '', { ...RAW, expires_at: Math.floor(Date.now() / 1000) + 600, attachment: true });
  const res = await fetch(url);
  if (res.status === 404) throw new StorageError('The backup file is missing from Cloudinary', 'missing');
  if (!res.ok || !res.body) throw new StorageError(`Cloudinary answered ${res.status}`);
  const file = tempFile(backupId, `download-${Date.now()}`);
  await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(file, { mode: 0o600 }));
  return { file, done: () => fsp.rm(file, { force: true }) };
};

export const fileExists = async (destination: BackupDestination, backupId: string, storageKey: string) => {
  try {
    if (destination === 'local') {
      await fsp.access(localFile(backupId));
      return path.basename(localFile(backupId)) === storageKey;
    }
    await cloudinary().api.resource(storageKey, RAW);
    return true;
  } catch {
    return false;
  }
};

export const removeFile = async (destination: BackupDestination, backupId: string, storageKey: string | null) => {
  if (destination === 'local') {
    await fsp.rm(localFile(backupId), { force: true });
    return;
  }
  if (!storageKey) return;
  const { result } = await cloudinary().uploader.destroy(storageKey, { ...RAW, invalidate: true });
  if (result !== 'ok' && result !== 'not found') throw new StorageError(`Cloudinary answered “${result}”`);
};

/** Left-over temporary files (a server that stopped mid-backup): removed at start. */
export const clearTempFiles = async () => {
  const dir = path.join(ensureBackupDir(), 'tmp');
  for (const name of await fsp.readdir(dir).catch(() => [] as string[])) {
    await fsp.rm(path.join(dir, name), { force: true }).catch(() => {});
  }
};
