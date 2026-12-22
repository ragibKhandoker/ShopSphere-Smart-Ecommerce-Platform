import type { EmailLogListResponse, EmailLogResponse, EmailLogStatsResponse, RetryEmailResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { emailLogStats, getEmailLog, listEmailLogs, retryEmailLog } from '../services/emailLogs.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { emailLogRequest, listEmailLogsRequest } from '../validators/emailLogValidator.ts';

// The email log, for admins (/api/v1/admin/email-logs). It shows how each email's delivery went; nobody can
// send an email to an address of their choice from here, only send a failed one again to its own recipient.

const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Email not found');

// GET /api/v1/admin/email-logs?status=&type=&search=&page=&limit=
export const getEmailLogs = async (req: Request, res: Reply<EmailLogListResponse>) => {
  res.json({ success: true, ...(await listEmailLogs(validated(req, listEmailLogsRequest).query)) });
};

// GET /api/v1/admin/email-logs/statistics
export const getEmailLogStats = async (_req: Request, res: Reply<EmailLogStatsResponse>) => {
  res.json({ success: true, stats: await emailLogStats() });
};

// GET /api/v1/admin/email-logs/:id
export const getEmailLogById = async (req: Request, res: Reply<EmailLogResponse>) => {
  const log = await getEmailLog(validated(req, emailLogRequest).params.id);
  if (!log) return notFound(res);
  res.json({ success: true, log });
};

// POST /api/v1/admin/email-logs/:id/retry   Only a failed email, once however often it is clicked.
export const retryEmail = async (req: Request, res: Reply<RetryEmailResponse>) => {
  const { result, log } = await retryEmailLog(validated(req, emailLogRequest).params.id);
  if (!result.ok) {
    if (result.problem === 'not_found' || !log) return notFound(res);
    return fail(
      res,
      409,
      'CONFLICT',
      result.problem === 'no_contents'
        ? 'This email can’t be sent again: its contents were removed before sending again was possible.'
        : log.status === 'sent'
          ? 'This email was already sent.'
          : 'This email is already waiting to be sent.',
    );
  }
  if (!log) return notFound(res);
  res.json({ success: true, message: `The email to ${log.recipient} will be sent again now.`, log });
};
