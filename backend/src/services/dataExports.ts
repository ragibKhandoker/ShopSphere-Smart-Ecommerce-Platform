import type { DataExport, DataExportFormat } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { accountPrivacyConfig } from '../config/accountPrivacy.ts';
import DataExportModel, { KEEP_HISTORY_DAYS } from '../models/DataExport.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { dataExportNotice } from '../views/notifications/index.ts';
import { buildExportFile, collectAccountData } from './accountData.ts';
import { queueEmail } from './emailService.ts';
import { notify } from './notifications.ts';

// Downloads of an account's own data (docs/ACCOUNT_DATA.md).
//
//   requestExport()   the owner asks: one export at a time, a few per day; it starts right away
//   processExports()  makes the files that are due (also those a restart interrupted)
//   expireExports()   deletes the files whose download period is over
//   exportFile()      the file, for its owner only
//
// The file lives in the DataExport document, never at a public address. Every lookup is by the
// signed-in account's id together with the export id, so nobody can reach another account's file.

const DAY_MS = 86_400_000;
type Id = mongoose.Types.ObjectId | string;

interface ExportDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  format: DataExportFormat;
  status: DataExport['status'];
  attempts: number;
  createdAt: Date;
  completedAt: Date | null;
  expiresAt: Date | null;
  fileName: string | null;
  size: number | null;
  downloadCount: number;
  errorCode: string | null;
}

export const exportView = (e: ExportDoc): BeforeJson<DataExport> => ({
  id: String(e._id),
  format: e.format,
  status: e.status,
  requestedAt: e.createdAt,
  completedAt: e.completedAt,
  expiresAt: e.status === 'completed' ? e.expiresAt : null,
  fileName: e.fileName,
  size: e.size,
  downloadCount: e.downloadCount,
  errorCode: e.errorCode,
});

const usedToday = (userId: Id, now = new Date()) => DataExportModel.countDocuments({ user: userId, createdAt: { $gt: new Date(now.getTime() - DAY_MS) } });

export const exportLimits = async (userId: Id) => {
  const cfg = accountPrivacyConfig();
  return { downloadHours: cfg.exportTtlHours, perDay: cfg.exportsPerDay, usedToday: await usedToday(userId) };
};

export type RequestResult = { ok: true; export: ExportDoc } | { ok: false; problem: 'in_progress'; export: ExportDoc } | { ok: false; problem: 'limit'; retryAfter: number };

/** Starts an export for the signed-in account. `userId` comes from the session, never from the request. */
export const requestExport = async (userId: string, format: DataExportFormat): Promise<RequestResult> => {
  const cfg = accountPrivacyConfig();
  const now = new Date();
  const busy = (await DataExportModel.findOne({ user: userId, status: { $in: ['pending', 'processing'] } }).lean()) as ExportDoc | null;
  if (busy) return { ok: false, problem: 'in_progress', export: busy };

  const recent = (await DataExportModel.find({ user: userId, createdAt: { $gt: new Date(now.getTime() - DAY_MS) } })
    .sort({ createdAt: 1 })
    .select('createdAt')
    .lean()) as { createdAt: Date }[];
  if (recent.length >= cfg.exportsPerDay) {
    const retryAfter = Math.max(1, Math.ceil((recent[0].createdAt.getTime() + DAY_MS - now.getTime()) / 1000));
    return { ok: false, problem: 'limit', retryAfter };
  }

  const doc = await DataExportModel.create({ user: userId, format, deleteAt: new Date(now.getTime() + KEEP_HISTORY_DAYS * DAY_MS) });
  const user = (await User.findById(userId).select('name email').lean()) as { name: string; email: string } | null;
  if (user) {
    await queueEmail({
      key: `data-export:${doc._id}:requested`,
      to: user.email,
      template: 'dataExportRequested',
      data: { name: user.name, format, requestedAt: now },
      user: userId,
    });
  }
  // Made in the background: the reply doesn't wait for it. The jobs pick it up too if this run is lost.
  setImmediate(() => void processExports());
  return { ok: true, export: doc.toObject() as unknown as ExportDoc };
};

/** Takes the next export to make, so that no other server makes it as well. */
const claim = (now: Date) =>
  DataExportModel.findOneAndUpdate(
    {
      $or: [
        { status: 'pending' },
        { status: 'processing', lockedUntil: { $lte: now } },
      ],
    },
    { $set: { status: 'processing', startedAt: now, lockedUntil: new Date(now.getTime() + accountPrivacyConfig().lockMs) }, $inc: { attempts: 1 } },
    { sort: { createdAt: 1 }, returnDocument: 'after' },
  ).lean() as Promise<ExportDoc | null>;

const tellOwner = async (doc: ExportDoc, ready: boolean, expiresAt?: Date) => {
  const user = (await User.findOne({ _id: doc.user, deletedAt: null }).select('name email').lean()) as { name: string; email: string } | null;
  if (!user) return;
  await notify(doc.user, `data-export:${doc._id}:${ready ? 'ready' : 'failed'}`, dataExportNotice(ready, expiresAt));
  await queueEmail({
    key: `data-export:${doc._id}:${ready ? 'ready' : 'failed'}`,
    to: user.email,
    template: ready ? 'dataExportReady' : 'dataExportFailed',
    data: { name: user.name, format: doc.format, requestedAt: doc.createdAt, ...(expiresAt && { expiresAt }) },
    user: doc.user,
  });
};

const fail = async (doc: ExportDoc, errorCode: string) => {
  await DataExportModel.updateOne(
    { _id: doc._id, status: 'processing' },
    { $set: { status: 'failed', errorCode, completedAt: new Date() }, $unset: { lockedUntil: 1, file: 1 } },
  );
  await tellOwner(doc, false);
};

/** Makes one export. Never throws: a failure is recorded on the export, with a safe code. */
const make = async (doc: ExportDoc) => {
  const cfg = accountPrivacyConfig();
  try {
    const now = new Date();
    const data = await collectAccountData(doc.user, doc.format, now);
    if (!data) return await fail(doc, 'ACCOUNT_NOT_FOUND');
    const file = buildExportFile(data, doc.format, now);
    if (file.data.length > cfg.maxExportBytes) return await fail(doc, 'EXPORT_TOO_LARGE');
    const expiresAt = new Date(Date.now() + cfg.exportTtlHours * 3_600_000);
    const saved = await DataExportModel.updateOne(
      { _id: doc._id, status: 'processing' },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          expiresAt,
          file: { data: file.data, name: file.name, contentType: file.contentType, size: file.data.length },
          fileName: file.name,
          size: file.data.length,
          errorCode: null,
        },
        $unset: { lockedUntil: 1 },
      },
    );
    if (saved.modifiedCount) await tellOwner(doc, true, expiresAt);
  } catch (err) {
    console.error(`[data-export] ${doc._id} failed:`, (err as Error).message);
    // A second try after a crash or a passing database problem; then it is given up.
    if (doc.attempts < 2) {
      await DataExportModel.updateOne({ _id: doc._id, status: 'processing' }, { $set: { status: 'pending' }, $unset: { lockedUntil: 1 } });
    } else {
      await fail(doc, 'EXPORT_FAILED');
    }
  }
};

let running: Promise<void> | null = null;

/** Makes every export that is due, one after another. Calls while it runs share the run. Never throws. */
export const processExports = (): Promise<void> => {
  if (running) return running;
  running = (async () => {
    try {
      for (let doc = await claim(new Date()); doc; doc = await claim(new Date())) await make(doc);
    } catch (err) {
      console.error('[data-export] stopped:', (err as Error).message);
    } finally {
      running = null;
    }
  })();
  return running;
};

/** Deletes the files whose download period is over. The row stays for the history, as expired. */
export const expireExports = async (now = new Date()) => {
  const { modifiedCount } = await DataExportModel.updateMany(
    { status: 'completed', expiresAt: { $lte: now } },
    { $set: { status: 'expired' }, $unset: { file: 1 } },
  );
  return modifiedCount;
};

export const latestExport = async (userId: Id) =>
  (await DataExportModel.findOne({ user: userId }).sort({ createdAt: -1 }).lean()) as ExportDoc | null;

export const exportHistory = async (userId: Id) =>
  (await DataExportModel.find({ user: userId }).sort({ createdAt: -1 }).limit(20).lean()) as unknown as ExportDoc[];

export type FileResult =
  | { ok: true; file: { data: Buffer; name: string; contentType: string; size: number } }
  | { ok: false; problem: 'not_found' | 'not_ready' | 'expired' };

/** The file of one of the owner's exports. Another account's export is "not found", like a missing one. */
export const exportFile = async (userId: Id, exportId: string, now = new Date()): Promise<FileResult> => {
  const doc = (await DataExportModel.findOne({ _id: exportId, user: userId }).select('+file status expiresAt').lean()) as
    | (ExportDoc & { file?: { data: { buffer?: ArrayBuffer } | Buffer; name: string; contentType: string; size: number } })
    | null;
  if (!doc) return { ok: false, problem: 'not_found' };
  if (doc.status === 'expired' || (doc.status === 'completed' && doc.expiresAt && doc.expiresAt <= now)) return { ok: false, problem: 'expired' };
  if (doc.status !== 'completed' || !doc.file) return { ok: false, problem: 'not_ready' };
  await DataExportModel.updateOne({ _id: doc._id }, { $inc: { downloadCount: 1 }, $set: { lastDownloadedAt: now } });
  const raw = doc.file.data;
  const data = Buffer.isBuffer(raw) ? raw : Buffer.from((raw as { buffer: ArrayBuffer }).buffer);
  return { ok: true, file: { data, name: doc.file.name, contentType: doc.file.contentType, size: doc.file.size } };
};

/** Account deletion: every export and its file go. */
export const deleteExportsOf = async (userId: Id) => (await DataExportModel.deleteMany({ user: userId })).deletedCount;
