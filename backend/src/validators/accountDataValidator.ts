import type { AdminDeletionQuery, CancelClosureRequest, ClosureReason, DataExportFormat, DataExportRequest, DeletionStatus } from '@shopsphere/shared';
import * as z from 'zod';
import { CLOSURE_PHRASE } from '../config/accountPrivacy.ts';
import { CLOSURE_REASONS, DELETION_STATUSES } from '../models/AccountDeletion.ts';
import { EXPORT_FORMATS } from '../models/DataExport.ts';
import { choice, emailCode, idInUrl, lineOfText, paging, refuseWith, searchText, sortOrder } from './commonValidator.ts';

// Data downloads and closing an account (/api/v1/account), and the deletions admins follow
// (/api/v1/admin/account-deletions). docs/ACCOUNT_DATA.md

// base64url of 32 random bytes: tokens come from our own replies.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// POST /api/v1/account/data-export   { format }
export const dataExportRequest = {
  body: z.strictObject({
    format: z.enum(EXPORT_FORMATS satisfies readonly DataExportFormat[], 'Choose JSON, CSV or ZIP'),
  }) satisfies z.ZodType<DataExportRequest>,
};

// GET /api/v1/account/data-export/download/:exportId
// Any id that isn't one of this account's exports is "not found": nothing tells whether it exists.
export const dataExportFileRequest = {
  params: z.object({ exportId: idInUrl('Export not found', 'NOT_FOUND', 404) }),
};

// POST /api/v1/account/closure/request
// The order of the checks is the controller's: dependencies, then the password, then the code.
export const closureRequest = {
  body: z.strictObject({
    confirmation: z
      .string(`Type ${CLOSURE_PHRASE} to confirm`)
      .trim()
      .refine((v) => v === CLOSURE_PHRASE, `Type ${CLOSURE_PHRASE} exactly, in capital letters`),
    acknowledged: z.literal(true, 'Tick the box to confirm that you understand'),
    password: z.string('Enter your password').max(128, 'Password is incorrect').optional(),
    challengeToken: z
      .string()
      .trim()
      .refine((v) => TOKEN_RE.test(v), { error: 'This verification is no longer valid. Request a new code.', ...refuseWith('SESSION_INVALID') })
      .optional(),
    code: emailCode.optional(),
    reason: z.enum(CLOSURE_REASONS satisfies readonly ClosureReason[], 'Choose a reason from the list').optional(),
    reasonText: lineOfText('Reason', { max: 300 }).optional(),
  }),
};

// POST /api/v1/account/closure/cancel   { restoreToken } (not signed in: the token is the proof)
export const cancelClosureRequest = {
  body: z.strictObject({
    restoreToken: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v.trim() : ''))
      .refine((v) => TOKEN_RE.test(v), {
        error: 'This link has expired. Sign in again to cancel the deletion.',
        ...refuseWith('RESTORE_TOKEN_INVALID'),
      }),
  }) satisfies z.ZodType<CancelClosureRequest>,
};

const STATUS_FILTERS = ['all', ...DELETION_STATUSES] as const satisfies readonly ('all' | DeletionStatus)[];

// GET /api/v1/admin/account-deletions?status=&search=&sortOrder=&page=&limit=
export const listDeletionsRequest = {
  query: z.object({
    status: choice('status', STATUS_FILTERS, 'all'),
    search: searchText,
    sortOrder,
    ...paging(20, 100),
  }) satisfies z.ZodType<AdminDeletionQuery>,
};

// GET /api/v1/admin/account-deletions/:id, POST /api/v1/admin/account-deletions/:id/retry
export const deletionRequest = { params: z.object({ id: idInUrl('Deletion request not found', 'NOT_FOUND', 404) }) };
