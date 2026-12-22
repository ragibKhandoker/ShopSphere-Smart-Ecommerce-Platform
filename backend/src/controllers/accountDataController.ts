import type { DataExportHistoryResponse, DataExportResponse, DataExportStatusResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { exportFile, exportHistory, exportLimits, exportView, latestExport, requestExport } from '../services/dataExports.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { dataExportFileRequest, dataExportRequest } from '../validators/accountDataValidator.ts';

// A copy of the signed-in account's data (Settings → Privacy & data; docs/ACCOUNT_DATA.md):
//
//   POST /api/v1/account/data-export                      { format } -> made in the background
//   GET  /api/v1/account/data-export/status               the newest one, and how many are left today
//   GET  /api/v1/account/data-export/history              the last 20
//   GET  /api/v1/account/data-export/download/:exportId   the file, while it can be downloaded
//
// The account always comes from the session: there is no way to name another one.

const me = (req: Request) => (req as Request & { user: AuthUser }).user.id;

const FORMAT_NAMES = { json: 'JSON', csv: 'CSV', zip: 'ZIP' } as const;

// POST /api/v1/account/data-export
export const createDataExport = async (req: Request, res: Reply<DataExportResponse>) => {
  const { format } = validated(req, dataExportRequest).body;
  const result = await requestExport(me(req), format);
  if (!result.ok) {
    if (result.problem === 'in_progress') {
      return fail(res, 409, 'EXPORT_IN_PROGRESS', 'Your previous download is still being prepared. We’ll let you know when it’s ready.');
    }
    res.set('Retry-After', String(result.retryAfter));
    return fail(res, 429, 'EXPORT_LIMIT', 'You’ve reached today’s limit of data downloads. Please try again later.', { retryAfter: result.retryAfter });
  }
  audit(req, { action: 'user.data_export_requested', category: 'user', description: `Copy of account data requested (${FORMAT_NAMES[format]})`, resourceType: 'data_export', resourceId: String(result.export._id), metadata: { format } });
  res.status(202).json({
    success: true,
    message: `We’re preparing your ${FORMAT_NAMES[format]} file. We’ll notify you and send an email when it’s ready.`,
    export: exportView(result.export),
  });
};

// GET /api/v1/account/data-export/status
export const getDataExportStatus = async (req: Request, res: Reply<DataExportStatusResponse>) => {
  const [latest, limits] = await Promise.all([latestExport(me(req)), exportLimits(me(req))]);
  res.json({ success: true, export: latest && exportView(latest), limits });
};

// GET /api/v1/account/data-export/history
export const getDataExportHistory = async (req: Request, res: Reply<DataExportHistoryResponse>) => {
  res.json({ success: true, exports: (await exportHistory(me(req))).map(exportView) });
};

// GET /api/v1/account/data-export/download/:exportId
export const downloadDataExport = async (req: Request, res: Response) => {
  const { exportId } = validated(req, dataExportFileRequest).params;
  const result = await exportFile(me(req), exportId);
  if (!result.ok) {
    if (result.problem === 'not_found') return fail(res, 404, 'NOT_FOUND', 'Export not found');
    if (result.problem === 'expired') return fail(res, 410, 'EXPORT_EXPIRED', 'This download has expired. Request a new one.');
    return fail(res, 409, 'EXPORT_NOT_READY', 'This file isn’t ready yet.');
  }
  const { data, name, contentType } = result.file;
  res.set({
    'Content-Type': contentType,
    'Content-Length': String(data.length),
    'Content-Disposition': `attachment; filename="${name}"`,
    // Personal data: never kept by the browser or anything in between.
    'Cache-Control': 'no-store, private',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
};
