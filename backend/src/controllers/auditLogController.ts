import type { AuditLogResponse, AuditLogsResponse, MyActivityResponse, UserAuditLogsResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { getAuditLogById, getAuditLogs, getSecurityEvents, getUserAuditLogs, myActivity } from '../services/auditLog.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { auditLogRequest, listAuditLogsRequest, myActivityRequest, userAuditLogsRequest } from '../validators/auditLogValidator.ts';

// The audit log (docs/AUDIT_LOG.md). Read only: there is no endpoint that creates, changes or deletes a
// record. Records are written by the server itself (services/auditLog.ts).
//   admins        every record, the security events, one account's history
//   everyone      their own activity, and nobody else's: the id is the access token's

// GET /api/v1/audit-logs   (admin)
export const listAuditLogs = async (req: Request, res: Reply<AuditLogsResponse>) => {
  res.json({ success: true, ...(await getAuditLogs(validated(req, listAuditLogsRequest).query)) });
};

// GET /api/v1/audit-logs/security-events   (admin)
export const listSecurityEvents = async (req: Request, res: Reply<AuditLogsResponse>) => {
  res.json({ success: true, ...(await getSecurityEvents(validated(req, listAuditLogsRequest).query)) });
};

// GET /api/v1/audit-logs/user/:userId   (admin)
export const listUserAuditLogs = async (req: Request, res: Reply<UserAuditLogsResponse>) => {
  const { params, query } = validated(req, userAuditLogsRequest);
  res.json({ success: true, ...(await getUserAuditLogs(params.userId, query)) });
};

// GET /api/v1/audit-logs/:id   (admin)
export const getAuditLog = async (req: Request, res: Reply<AuditLogResponse>) => {
  const log = await getAuditLogById(validated(req, auditLogRequest).params.id);
  if (!log) return fail(res, 404, 'NOT_FOUND', 'Audit record not found');
  res.json({ success: true, log });
};

// GET /api/v1/audit-logs/my-activity   (signed in)
export const getMyActivity = async (req: Request, res: Reply<MyActivityResponse>) => {
  const { id } = (req as Request & { user: AuthUser }).user;
  res.json({ success: true, ...(await myActivity(id, validated(req, myActivityRequest).query)) });
};
