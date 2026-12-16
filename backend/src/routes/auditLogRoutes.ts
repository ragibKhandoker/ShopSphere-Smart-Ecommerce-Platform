import { Router } from 'express';
import { getAuditLog, getMyActivity, listAuditLogs, listSecurityEvents, listUserAuditLogs } from '../controllers/auditLogController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { noStore } from '../middleware/cookieAuthMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { auditLogRequest, listAuditLogsRequest, myActivityRequest, userAuditLogsRequest } from '../validators/auditLogValidator.ts';

// The audit log and security events (docs/AUDIT_LOG.md). GET only: records can't be created, changed or
// deleted through the API. Replies are never cached: they name people and IP addresses.
const router = Router();

router.use(authMiddleware, noStore);

// Any signed-in account, about itself. Before the admin check.
router.get('/my-activity', validateRequest(myActivityRequest), getMyActivity);

router.use(authorize('admin'));

router.get('/', validateRequest(listAuditLogsRequest), listAuditLogs);
router.get('/security-events', validateRequest(listAuditLogsRequest), listSecurityEvents);
router.get('/user/:userId', validateRequest(userAuditLogsRequest), listUserAuditLogs);
router.get('/:id', validateRequest(auditLogRequest), getAuditLog);

export default router;
