import mongoose from 'mongoose';

// A copy of an account's data that its owner asked for (services/dataExports.ts, docs/ACCOUNT_DATA.md).
//
//   pending → processing → completed  (file stored here, downloadable until expiresAt)
//                        ↘ failed     (errorCode says why, never the data)
//   completed → expired               (the file is removed once expiresAt has passed)
//
// The file is kept in this document, not on disk or at a public URL: only GET /api/v1/account/data-export/
// download/:id, for the signed-in owner, can read it. The row itself (without the file) stays for the
// download history and disappears after 90 days (TTL on deleteAt).

export const EXPORT_STATUSES = ['pending', 'processing', 'completed', 'failed', 'expired'] as const;
export const EXPORT_FORMATS = ['json', 'csv', 'zip'] as const;
export const KEEP_HISTORY_DAYS = 90;

const dataExportSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    format: { type: String, enum: EXPORT_FORMATS, required: true, immutable: true },
    status: { type: String, enum: EXPORT_STATUSES, required: true, default: 'pending' },
    attempts: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    // Never loaded unless asked for: lists don't carry megabytes around.
    file: {
      type: new mongoose.Schema(
        {
          data: { type: Buffer, required: true },
          name: { type: String, required: true },
          contentType: { type: String, required: true },
          size: { type: Number, required: true, min: 0 },
        },
        { _id: false },
      ),
      default: undefined,
      select: false,
    },
    // Kept outside `file`, so the history shows them after the file is gone.
    fileName: { type: String, default: null },
    size: { type: Number, default: null },
    errorCode: { type: String, default: null, maxlength: 40 },
    downloadCount: { type: Number, default: 0, min: 0 },
    lastDownloadedAt: { type: Date, default: null },
    deleteAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// The owner's history, newest first; the jobs looking for work.
dataExportSchema.index({ user: 1, createdAt: -1 });
dataExportSchema.index({ status: 1, lockedUntil: 1 });
dataExportSchema.index({ status: 1, expiresAt: 1 });
dataExportSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('DataExport', dataExportSchema);
