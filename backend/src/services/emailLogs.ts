import type { EmailLog, EmailLogDetail, EmailLogStats, EmailLogStatus, EmailType } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import EmailJob from '../models/EmailJob.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import type { EmailLogFilters } from '../validators/emailLogValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { emailTypeOf } from '../views/emails/index.ts';
import { MAX_EMAIL_ATTEMPTS, retryEmailJob, type RetryResult } from './emailService.ts';
import { escapeRegex } from './productListing.ts';

// The email log for admins (/api/v1/admin/email-logs): the email jobs as they are, without their contents.
// What a job was sent with (`data`: names, addresses, order lines) never leaves the server.

interface JobDoc {
  _id: mongoose.Types.ObjectId;
  key: string;
  to: string;
  template: string;
  type?: string;
  data?: unknown;
  order?: mongoose.Types.ObjectId;
  orderNumber?: string;
  subject?: string;
  status: EmailLogStatus;
  attempts: number;
  nextAttemptAt?: Date;
  lastAttemptAt?: Date;
  sentAt?: Date;
  lastError?: string;
  retries?: number;
  retriedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** Everything but the contents; `data` only to know whether it can be sent again. */
const FIELDS = '-data -lockedUntil';

const view = (j: JobDoc, hasContents: boolean): BeforeJson<EmailLog> => ({
  id: String(j._id),
  // Jobs from before types were kept: worked out from the template.
  type: (j.type as EmailType | undefined) ?? emailTypeOf(j.template),
  status: j.status,
  recipient: j.to,
  subject: j.subject ?? null,
  orderId: j.order ? String(j.order) : null,
  orderNumber: j.orderNumber ?? null,
  attempts: j.attempts,
  maxAttempts: MAX_EMAIL_ATTEMPTS,
  lastAttemptAt: j.lastAttemptAt ?? null,
  nextAttemptAt: j.status === 'pending' ? (j.nextAttemptAt ?? null) : null,
  sentAt: j.sentAt ?? null,
  lastError: j.lastError ?? null,
  retries: j.retries ?? 0,
  canRetry: j.status === 'failed' && hasContents,
  createdAt: j.createdAt,
  updatedAt: j.updatedAt,
});

const detailView = (j: JobDoc, hasContents: boolean): BeforeJson<EmailLogDetail> => ({
  ...view(j, hasContents),
  event: j.key,
  retriedAt: j.retriedAt ?? null,
});

/** The ids of the jobs, out of these, that still have their contents. */
const withContents = async (ids: mongoose.Types.ObjectId[]) =>
  new Set((await EmailJob.find({ _id: { $in: ids }, data: { $exists: true } }).select('_id').lean()).map((j) => String(j._id)));

/** ?search=: an order number ("SS-2612", "#SS-2612…") or part of the recipient's address. */
const searchFilter = (search: string) => {
  if (!search) return {};
  const text = search.replace(/^#/, '');
  const re = new RegExp(escapeRegex(text), 'i');
  return { $or: [{ orderNumber: re }, { to: re }] };
};

export const listEmailLogs = async ({ status, type, search, page, limit }: EmailLogFilters) => {
  const filter = {
    ...(status !== 'all' && { status }),
    ...(type !== 'all' && { type }),
    ...searchFilter(search),
  };
  const [jobs, total] = await Promise.all([
    EmailJob.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).select(FIELDS).lean() as unknown as Promise<JobDoc[]>,
    EmailJob.countDocuments(filter),
  ]);
  const retryable = await withContents(jobs.filter((j) => j.status === 'failed').map((j) => j._id));
  return { logs: jobs.map((j) => view(j, retryable.has(String(j._id)))), total, page, pages: Math.ceil(total / limit) };
};

export const getEmailLog = async (id: string) => {
  const job = (await EmailJob.findById(id).select(FIELDS).lean()) as unknown as JobDoc | null;
  if (!job) return null;
  return detailView(job, job.status === 'failed' && (await withContents([job._id])).size > 0);
};

const DAY = 24 * 60 * 60 * 1000;

export const emailLogStats = async (): Promise<EmailLogStats> => {
  const since = new Date(Date.now() - DAY);
  const [byStatus, byType, today] = await Promise.all([
    EmailJob.aggregate<{ _id: EmailLogStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    EmailJob.aggregate<{ _id: { type: string | null; template: string }; total: number; sent: number; failed: number }>([
      {
        $group: {
          _id: { type: '$type', template: '$template' },
          total: { $sum: 1 },
          sent: { $sum: { $cond: [{ $eq: ['$status', 'sent'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
        },
      },
    ]),
    EmailJob.aggregate<{ _id: EmailLogStatus; n: number }>([
      { $match: { updatedAt: { $gte: since }, status: { $in: ['sent', 'failed'] } } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
  ]);
  const count = (list: { _id: EmailLogStatus; n: number }[], status: EmailLogStatus) => list.find((s) => s._id === status)?.n ?? 0;

  // Old jobs have no type: counted under the one their template gives.
  const types = new Map<EmailType, EmailLogStats['byType'][number]>();
  for (const row of byType) {
    const type = (row._id.type as EmailType | null) ?? emailTypeOf(row._id.template);
    const t = types.get(type) ?? { type, total: 0, sent: 0, failed: 0 };
    t.total += row.total;
    t.sent += row.sent;
    t.failed += row.failed;
    types.set(type, t);
  }

  const sent = count(byStatus, 'sent');
  const pending = count(byStatus, 'pending');
  const sending = count(byStatus, 'sending');
  const failed = count(byStatus, 'failed');
  return {
    total: sent + pending + sending + failed,
    sent,
    pending,
    sending,
    failed,
    today: { sent: count(today, 'sent'), failed: count(today, 'failed') },
    byType: [...types.values()].sort((a, b) => b.total - a.total),
  };
};

/** Sends a failed email again, and answers with how it is now. */
export const retryEmailLog = async (id: string): Promise<{ result: RetryResult; log: BeforeJson<EmailLogDetail> | null }> => {
  const result = await retryEmailJob(id);
  return { result, log: await getEmailLog(id) };
};
