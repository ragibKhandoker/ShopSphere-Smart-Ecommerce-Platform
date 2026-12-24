import type { EmailLogQuery, EmailLogStatus, EmailType } from '@shopsphere/shared';
import * as z from 'zod';
import { EMAIL_JOB_STATUSES } from '../models/EmailJob.ts';
import { choice, idInUrl, paging, searchText } from './commonValidator.ts';

// The email log (/api/v1/admin/email-logs, admins only).

export const EMAIL_TYPES = [
  'order_received',
  'order_confirmed',
  'order_shipped',
  'order_delivered',
  'order_cancelled',
  'order_update',
  'payment_received',
  'refund',
  'cancellation_request',
  'seller_new_order',
  'welcome',
  'security',
  'account_data',
  'account_closure',
  'back_in_stock',
  'low_stock_alert',
  'sold_out_alert',
  'price_drop',
  'saved_low_stock',
  'referral',
  'contact',
  'activity',
  'promotion',
  'announcement',
] as const satisfies readonly EmailType[];

const STATUS_FILTERS = ['all', ...EMAIL_JOB_STATUSES] as const satisfies readonly (EmailLogStatus | 'all')[];
const TYPE_FILTERS = ['all', ...EMAIL_TYPES] as const;

// GET /api/v1/admin/email-logs?status=&type=&search=&page=&limit=
export const listEmailLogsRequest = {
  query: z.object({
    status: choice('status', STATUS_FILTERS, 'all'),
    type: choice('type', TYPE_FILTERS, 'all'),
    search: searchText,
    ...paging(20, 100),
  }) satisfies z.ZodType<Required<EmailLogQuery>>,
};

export type EmailLogFilters = z.output<typeof listEmailLogsRequest.query>;

// GET /api/v1/admin/email-logs/:id, POST /api/v1/admin/email-logs/:id/retry
export const emailLogRequest = { params: z.object({ id: idInUrl('Email not found', 'NOT_FOUND', 404) }) };
