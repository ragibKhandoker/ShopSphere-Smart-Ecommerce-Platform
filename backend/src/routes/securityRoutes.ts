import express, { Router } from 'express';
import { getCspReports, receiveCspReport } from '../controllers/securityController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { noStore } from '../middleware/cookieAuthMiddleware.ts';
import { cspReportLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { cspReportRequest, listCspReportsRequest } from '../validators/securityValidator.ts';

// Content-Security-Policy reports (docs/SECURITY_HEADERS.md).
const router = Router();

// Browsers send reports as application/csp-report or application/reports+json, which the app's JSON parser
// (application/json only) leaves alone. Read here, 16 KB at most: a report is a few hundred bytes.
const reportBody = express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' });

router.post('/csp-report', cspReportLimiter, reportBody, validateRequest(cspReportRequest), receiveCspReport);

router.get('/csp-reports', authMiddleware, authorize('admin'), noStore, validateRequest(listCspReportsRequest), getCspReports);

export default router;
