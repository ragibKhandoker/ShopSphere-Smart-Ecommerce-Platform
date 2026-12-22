import type { CspReportListResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { listCspReports, recordCspReports } from '../services/cspReports.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { cspReportRequest, listCspReportsRequest } from '../validators/securityValidator.ts';

// Content-Security-Policy reports (docs/SECURITY_HEADERS.md).

// POST /api/v1/security/csp-report   (browsers; no sign-in)
// Always 204 for a well-formed report, kept or not: the sender learns nothing about what is stored.
export const receiveCspReport = async (req: Request, res: Response) => {
  await recordCspReports(validated(req, cspReportRequest).body, `${req.protocol}://${req.get('host') ?? ''}`);
  res.status(204).end();
};

// GET /api/v1/security/csp-reports?search=&directive=&disposition=&page=&limit=   (admin)
export const getCspReports = async (req: Request, res: Reply<CspReportListResponse>) => {
  res.json({ success: true, ...(await listCspReports(validated(req, listCspReportsRequest).query)) });
};
