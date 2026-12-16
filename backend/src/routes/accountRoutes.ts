import { Router } from 'express';
import {
  cancelClosureByToken,
  createClosureRequest,
  getClosureDependencies,
  getClosureStatus,
  sendClosureCode,
} from '../controllers/accountClosureController.ts';
import { createDataExport, downloadDataExport, getDataExportHistory, getDataExportStatus } from '../controllers/accountDataController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { closureLimiter, dataExportLimiter, restoreLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { cancelClosureRequest, closureRequest, dataExportFileRequest, dataExportRequest } from '../validators/accountDataValidator.ts';

// The signed-in account's data and closing it (docs/ACCOUNT_DATA.md). Every route works on the account
// of the session only.
const router = Router();

// Not signed in: a closed account can't sign in. The token from its refused sign-in is the proof.
router.post('/closure/cancel', restoreLimiter, validateRequest(cancelClosureRequest), cancelClosureByToken);

router.use(authMiddleware);

router.post('/data-export', dataExportLimiter, validateRequest(dataExportRequest), createDataExport);
router.get('/data-export/status', getDataExportStatus);
router.get('/data-export/history', getDataExportHistory);
router.get('/data-export/download/:exportId', dataExportLimiter, validateRequest(dataExportFileRequest), downloadDataExport);

router.get('/closure/dependencies', getClosureDependencies);
router.post('/closure/code', closureLimiter, sendClosureCode);
router.post('/closure/request', closureLimiter, validateRequest(closureRequest), createClosureRequest);
router.get('/closure/status', getClosureStatus);

export default router;
