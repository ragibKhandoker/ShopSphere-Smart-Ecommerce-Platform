// Audit log and security events (docs/AUDIT_LOG.md). Written by the server when something worth tracing
// happens: sign-ins, account changes, admin and seller actions, refused requests. Never changed or deleted
// through the API. Holds no passwords, codes, tokens or payment details.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

export type AuditCategory = 'authentication' | 'user' | 'business' | 'security';
export type AuditStatus = 'SUCCESS' | 'FAILED' | 'WARNING';
/** How much a security event matters. info for everyday events. */
export type AuditSeverity = 'info' | 'low' | 'medium' | 'high';

/** Every action the server records. */
export type AuditAction =
  // Authentication
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.logout'
  | 'auth.logout_all'
  | 'auth.session_revoked'
  | 'auth.multiple_failed_logins'
  | 'auth.account_locked'
  | 'auth.account_unlocked'
  | 'auth.two_factor_failed'
  | 'auth.two_factor_enabled'
  | 'auth.two_factor_disabled'
  | 'auth.password_changed'
  | 'auth.password_reset_requested'
  | 'auth.password_reset_completed'
  | 'auth.google_linked'
  // User account
  | 'user.registered'
  | 'user.profile_updated'
  | 'user.email_changed'
  | 'user.phone_changed'
  | 'user.activated'
  | 'user.deactivated'
  | 'user.closure_requested'
  | 'user.closure_cancelled'
  | 'user.deleted'
  | 'user.removed'
  | 'user.data_export_requested'
  // Business
  | 'product.created'
  | 'product.updated'
  | 'product.deleted'
  | 'semantic_search.retry'
  | 'search_evaluation.run'
  | 'search_evaluation.baseline'
  | 'listing.approved'
  | 'listing.rejected'
  | 'listing.changes_requested'
  | 'listing.escalated'
  | 'listing.reviewed'
  | 'listing.reanalyzed'
  | 'moderation_job.retried'
  | 'moderation_job.cancelled'
  | 'moderation_rule.created'
  | 'moderation_rule.updated'
  | 'moderation_rule.deleted'
  | 'listing.photo_reviewed'
  | 'image_hashes.reprocessed'
  | 'price_anomaly.reviewed'
  | 'cod_risk.reviewed'
  | 'cod_risk.contact_logged'
  | 'cod_risk.reanalyzed'
  | 'cod_risk.reconciled'
  | 'brand.created'
  | 'brand.updated'
  | 'brand.status_changed'
  | 'brand.deleted'
  | 'order.placed'
  | 'order.status_updated'
  | 'order.cancelled'
  | 'order.payment_updated'
  | 'order.return_updated'
  | 'seller.applied'
  | 'seller.reviewed'
  | 'seller.shop_updated'
  | 'question.moderated'
  | 'campaign.created'
  | 'campaign.updated'
  | 'campaign.paused'
  | 'campaign.resumed'
  | 'campaign.cancelled'
  | 'campaign.deleted'
  | 'referral.settings_updated'
  | 'seller.commission_updated'
  | 'commission.updated'
  | 'referral.reviewed'
  | 'message.created'
  | 'message.updated'
  | 'message.deleted'
  | 'message.scheduled'
  | 'message.cancelled'
  | 'message.sent'
  | 'message.retried'
  | 'help_article.created'
  | 'help_article.updated'
  | 'help_article.deleted'
  // Legal pages, business details and contact inquiries (docs/LEGAL_PAGES.md)
  | 'legal_page.created'
  | 'legal_page.updated'
  | 'legal_page.published'
  | 'legal_page.archived'
  | 'legal_page.deleted'
  | 'business_info.updated'
  | 'contact_inquiry.updated'
  // Database maintenance (docs/DATABASE_MAINTENANCE.md)
  | 'database.backup_created'
  | 'database.backup_verified'
  | 'database.backup_downloaded'
  | 'database.backup_updated'
  | 'database.backup_deleted'
  | 'database.restore_started'
  | 'database.restore_completed'
  | 'database.restore_failed'
  | 'database.cleanup_previewed'
  | 'database.cleanup_executed'
  | 'database.settings_updated'
  | 'database.schedule_created'
  | 'database.schedule_updated'
  | 'database.schedule_deleted'
  | 'database.retention_applied'
  // Security
  | 'security.token_invalid'
  | 'security.unauthorized'
  | 'security.permission_denied'
  | 'security.new_device_login'
  | 'security.unusual_ip_logins'
  | 'security.refresh_token_reused'
  | 'security.rate_limited';

/** One audit record as admins see it. metadata never holds secrets: the server strips them before saving. */
export interface AuditLogEntry {
  id: string;
  userId: string | null;
  userName: string;
  userEmail: string;
  action: AuditAction;
  category: AuditCategory;
  description: string;
  resourceType: string;
  resourceId: string;
  ipAddress: string;
  userAgent: string;
  /** "Chrome on Windows", from the user agent. */
  device: string;
  status: AuditStatus;
  severity: AuditSeverity;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: IsoDate;
}

/** GET /api/v1/audit-logs, /security-events and /user/:userId */
export interface AuditLogQuery {
  /** Part of the user's name or email. */
  search?: string;
  action?: AuditAction;
  category?: 'all' | AuditCategory;
  status?: 'all' | AuditStatus;
  severity?: 'all' | AuditSeverity;
  /** Calendar days, YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  /** An exact IP address. */
  ip?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface AuditLogStats {
  total: number;
  successful: number;
  failed: number;
  /** Security events marked WARNING or FAILED. */
  securityAlerts: number;
  /** In the last 24 hours. */
  last24h: { total: number; failed: number; securityAlerts: number };
}

export type AuditLogsResponse = PaginatedResponse<'logs', AuditLogEntry> & { stats: AuditLogStats };
export type AuditLogResponse = ApiOk<{ log: AuditLogEntry }>;
export type UserAuditLogsResponse = PaginatedResponse<'logs', AuditLogEntry> & {
  user: { id: string; name: string; email: string } | null;
};

// ---------- The signed-in user's own activity ----------

/** GET /api/v1/audit-logs/my-activity. Without other users, metadata or user agents. */
export interface MyActivityEntry {
  id: string;
  action: AuditAction;
  category: AuditCategory;
  description: string;
  status: AuditStatus;
  ipAddress: string;
  device: string;
  createdAt: IsoDate;
}

export interface MyActivityQuery {
  category?: 'all' | AuditCategory;
  page?: number;
  limit?: number;
}

export type MyActivityResponse = PaginatedResponse<'activity', MyActivityEntry>;
