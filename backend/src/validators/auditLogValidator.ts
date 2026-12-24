import type { AuditAction, AuditCategory, AuditLogQuery, AuditSeverity, AuditStatus, MyActivityQuery } from '@shopsphere/shared';
import { isIP } from 'node:net';
import * as z from 'zod';
import { AUDIT_CATEGORIES, AUDIT_SEVERITIES, AUDIT_STATUSES } from '../models/AuditLog.ts';
import { choice, dayInUrl, idInUrl, optionalInUrl, paging, searchText, sortOrder } from './commonValidator.ts';

// The audit log (/api/v1/audit-logs). Every value is checked against a fixed list or a strict pattern before
// it gets near a query, so nothing a client sends can become a MongoDB operator.

/** Every action, once. A Record so the compiler complains when one is added to the shared type but not here. */
const ACTIONS: Record<AuditAction, true> = {
  'auth.login': true,
  'auth.login_failed': true,
  'auth.logout': true,
  'auth.logout_all': true,
  'auth.session_revoked': true,
  'auth.multiple_failed_logins': true,
  'auth.account_locked': true,
  'auth.account_unlocked': true,
  'auth.two_factor_failed': true,
  'auth.two_factor_enabled': true,
  'auth.two_factor_disabled': true,
  'auth.password_changed': true,
  'auth.password_reset_requested': true,
  'auth.password_reset_completed': true,
  'auth.google_linked': true,
  'user.registered': true,
  'user.profile_updated': true,
  'user.email_changed': true,
  'user.phone_changed': true,
  'user.activated': true,
  'user.deactivated': true,
  'user.closure_requested': true,
  'user.closure_cancelled': true,
  'user.deleted': true,
  'user.removed': true,
  'user.data_export_requested': true,
  'product.created': true,
  'product.updated': true,
  'listing.approved': true,
  'listing.rejected': true,
  'listing.changes_requested': true,
  'listing.escalated': true,
  'listing.reviewed': true,
  'listing.reanalyzed': true,
  'moderation_job.retried': true,
  'moderation_job.cancelled': true,
  'moderation_rule.created': true,
  'moderation_rule.updated': true,
  'moderation_rule.deleted': true,
  'listing.photo_reviewed': true,
  'image_hashes.reprocessed': true,
  'price_anomaly.reviewed': true,
  'cod_risk.reviewed': true,
  'cod_risk.contact_logged': true,
  'cod_risk.reanalyzed': true,
  'cod_risk.reconciled': true,
  'product.deleted': true,
  'semantic_search.retry': true,
  'search_evaluation.run': true,
  'search_evaluation.baseline': true,
  'brand.created': true,
  'brand.updated': true,
  'brand.status_changed': true,
  'brand.deleted': true,
  'order.placed': true,
  'order.status_updated': true,
  'order.cancelled': true,
  'order.payment_updated': true,
  'order.return_updated': true,
  'seller.applied': true,
  'seller.reviewed': true,
  'seller.shop_updated': true,
  'seller.commission_updated': true,
  'commission.updated': true,
  'question.moderated': true,
  'campaign.created': true,
  'campaign.updated': true,
  'campaign.paused': true,
  'campaign.resumed': true,
  'campaign.cancelled': true,
  'campaign.deleted': true,
  'message.created': true,
  'message.updated': true,
  'message.deleted': true,
  'message.scheduled': true,
  'message.cancelled': true,
  'message.sent': true,
  'message.retried': true,
  'help_article.created': true,
  'help_article.updated': true,
  'help_article.deleted': true,
  'legal_page.created': true,
  'legal_page.updated': true,
  'legal_page.published': true,
  'legal_page.archived': true,
  'legal_page.deleted': true,
  'business_info.updated': true,
  'contact_inquiry.updated': true,
  'database.backup_created': true,
  'database.backup_verified': true,
  'database.backup_downloaded': true,
  'database.backup_updated': true,
  'database.backup_deleted': true,
  'database.restore_started': true,
  'database.restore_completed': true,
  'database.restore_failed': true,
  'database.cleanup_previewed': true,
  'database.cleanup_executed': true,
  'database.settings_updated': true,
  'database.schedule_created': true,
  'database.schedule_updated': true,
  'database.schedule_deleted': true,
  'database.retention_applied': true,
  'referral.settings_updated': true,
  'referral.reviewed': true,
  'security.token_invalid': true,
  'security.unauthorized': true,
  'security.permission_denied': true,
  'security.new_device_login': true,
  'security.unusual_ip_logins': true,
  'security.refresh_token_reused': true,
  'security.rate_limited': true,
};
export const AUDIT_ACTIONS = Object.keys(ACTIONS) as AuditAction[];

const CATEGORY_FILTERS = ['all', ...AUDIT_CATEGORIES] as const satisfies readonly ('all' | AuditCategory)[];
const STATUS_FILTERS = ['all', ...AUDIT_STATUSES] as const satisfies readonly ('all' | AuditStatus)[];
const SEVERITY_FILTERS = ['all', ...AUDIT_SEVERITIES] as const satisfies readonly ('all' | AuditSeverity)[];

const actionFilter = optionalInUrl(
  z
    .string('action must be a text')
    .refine((v) => (AUDIT_ACTIONS as string[]).includes(v), 'action is not a known audit action')
    .transform((v) => v as AuditAction)
    .optional(),
);

/** An exact IPv4 or IPv6 address, as the server records it. */
const ipFilter = optionalInUrl(
  z
    .string('ip must be a text')
    .trim()
    .max(64, 'ip must be an IP address')
    .refine((v) => isIP(v) !== 0, 'ip must be an IP address, e.g. 203.0.113.7')
    .optional(),
);

const listQuery = z
  .object({
    search: searchText,
    action: actionFilter,
    category: choice('category', CATEGORY_FILTERS, 'all'),
    status: choice('status', STATUS_FILTERS, 'all'),
    severity: choice('severity', SEVERITY_FILTERS, 'all'),
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    ip: ipFilter,
    sortOrder: sortOrder.default('desc'),
    ...paging(20, 100),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { error: 'from must be on or before to', path: ['to'] }) satisfies z.ZodType<AuditLogQuery>;

// GET /api/v1/audit-logs, /api/v1/audit-logs/security-events
export const listAuditLogsRequest = { query: listQuery };
export type AuditLogFilters = z.output<typeof listQuery>;

// GET /api/v1/audit-logs/:id
export const auditLogRequest = { params: z.object({ id: idInUrl('Audit record not found', 'NOT_FOUND', 404) }) };

// GET /api/v1/audit-logs/user/:userId
export const userAuditLogsRequest = {
  params: z.object({ userId: idInUrl('User not found', 'NOT_FOUND', 404) }),
  query: listQuery,
};

// GET /api/v1/audit-logs/my-activity
const myQuery = z.object({
  category: choice('category', CATEGORY_FILTERS, 'all'),
  ...paging(10, 50),
}) satisfies z.ZodType<Required<MyActivityQuery>>;

export const myActivityRequest = { query: myQuery };
export type MyActivityFilters = z.output<typeof myQuery>;
