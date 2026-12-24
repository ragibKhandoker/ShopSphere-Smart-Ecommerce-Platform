// Words for the audit log and security events (pages/admin/AdminAuditLogsPage.tsx, the security page).
import type { AuditAction, AuditCategory, AuditSeverity, AuditStatus } from '../types/auditLog.ts';

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  'auth.login': 'Signed in',
  'auth.login_failed': 'Sign-in failed',
  'auth.logout': 'Signed out',
  'auth.logout_all': 'Signed out everywhere',
  'auth.session_revoked': 'Device signed out',
  'auth.multiple_failed_logins': 'Repeated wrong passwords',
  'auth.account_locked': 'Sign-in paused',
  'auth.account_unlocked': 'Sign-in unpaused',
  'auth.two_factor_failed': 'Wrong sign-in code',
  'auth.two_factor_enabled': 'Two-step sign-in on',
  'auth.two_factor_disabled': 'Two-step sign-in off',
  'auth.password_changed': 'Password changed',
  'auth.password_reset_requested': 'Password reset requested',
  'auth.password_reset_completed': 'Password reset',
  'auth.google_linked': 'Google linked',
  'user.registered': 'Account created',
  'user.profile_updated': 'Profile updated',
  'user.email_changed': 'Email changed',
  'user.phone_changed': 'Phone changed',
  'user.activated': 'Account unblocked',
  'user.deactivated': 'Account blocked',
  'user.closure_requested': 'Account closing',
  'user.closure_cancelled': 'Account restored',
  'user.deleted': 'Account deleted',
  'user.removed': 'Account removed by admin',
  'user.data_export_requested': 'Data download requested',
  'product.created': 'Product created',
  'product.updated': 'Product updated',
  'listing.approved': 'Listing approved',
  'listing.rejected': 'Listing rejected',
  'listing.changes_requested': 'Listing changes requested',
  'listing.escalated': 'Listing escalated',
  'listing.reviewed': 'Listing reviewed (moderation center)',
  'listing.reanalyzed': 'Listing re-analyzed',
  'moderation_job.retried': 'Moderation job retried',
  'moderation_job.cancelled': 'Moderation job cancelled',
  'moderation_rule.created': 'Moderation rule created',
  'moderation_rule.updated': 'Moderation rule updated',
  'moderation_rule.deleted': 'Moderation rule deleted',
  'listing.photo_reviewed': 'Photo match reviewed',
  'image_hashes.reprocessed': 'Photo hashes reprocessed',
  'price_anomaly.reviewed': 'Price alert reviewed',
  'cod_risk.reviewed': 'COD risk reviewed',
  'cod_risk.contact_logged': 'COD customer call logged',
  'cod_risk.reanalyzed': 'COD risk analysed again',
  'cod_risk.reconciled': 'COD risk profile reconciled',
  'product.deleted': 'Product deleted',
  'semantic_search.retry': 'Product embeddings retried',
  'search_evaluation.run': 'Search evaluation started',
  'search_evaluation.baseline': 'Search evaluation baseline saved',
  'brand.created': 'Brand created',
  'brand.updated': 'Brand updated',
  'brand.status_changed': 'Brand status changed',
  'brand.deleted': 'Brand deleted',
  'order.placed': 'Order placed',
  'order.status_updated': 'Order status changed',
  'order.cancelled': 'Order cancelled',
  'order.payment_updated': 'Payment updated',
  'order.return_updated': 'Return updated',
  'seller.applied': 'Seller application',
  'seller.reviewed': 'Seller reviewed',
  'seller.shop_updated': 'Shop updated',
  'question.moderated': 'Product question moderated',
  'message.created': 'Admin message drafted',
  'message.updated': 'Admin message edited',
  'message.deleted': 'Admin message deleted',
  'message.scheduled': 'Admin message scheduled',
  'message.cancelled': 'Admin message cancelled',
  'message.sent': 'Admin message sent',
  'message.retried': 'Admin message retried',
  'help_article.created': 'Help article created',
  'help_article.updated': 'Help article updated',
  'help_article.deleted': 'Help article deleted',
  'legal_page.created': 'Legal page created',
  'legal_page.updated': 'Legal page draft updated',
  'legal_page.published': 'Legal page published',
  'legal_page.archived': 'Legal page archived',
  'legal_page.deleted': 'Legal page deleted',
  'business_info.updated': 'Business details updated',
  'contact_inquiry.updated': 'Contact inquiry updated',
  'database.backup_created': 'Database backup created',
  'database.backup_verified': 'Database backup verified',
  'database.backup_downloaded': 'Database backup downloaded',
  'database.backup_updated': 'Database backup changed',
  'database.backup_deleted': 'Database backup deleted',
  'database.restore_started': 'Database restore started',
  'database.restore_completed': 'Database restored',
  'database.restore_failed': 'Database restore failed',
  'database.cleanup_previewed': 'Data clean-up previewed',
  'database.cleanup_executed': 'Data clean-up run',
  'database.settings_updated': 'Clean-up settings changed',
  'database.schedule_created': 'Backup schedule created',
  'database.schedule_updated': 'Backup schedule changed',
  'database.schedule_deleted': 'Backup schedule deleted',
  'database.retention_applied': 'Old backups removed',
  'campaign.created': 'Campaign created',
  'campaign.updated': 'Campaign updated',
  'campaign.paused': 'Campaign paused',
  'campaign.resumed': 'Campaign resumed',
  'campaign.cancelled': 'Campaign cancelled',
  'campaign.deleted': 'Campaign deleted',
  'referral.settings_updated': 'Referral settings saved',
  'seller.commission_updated': 'Seller commission changed',
  'commission.updated': 'Platform commission changed',
  'referral.reviewed': 'Referral reviewed',
  'security.token_invalid': 'Invalid token',
  'security.unauthorized': 'Unauthorized request',
  'security.permission_denied': 'Permission denied',
  'security.new_device_login': 'New device sign-in',
  'security.unusual_ip_logins': 'Unusual sign-in locations',
  'security.refresh_token_reused': 'Session token reused',
  'security.rate_limited': 'Too many requests',
};

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as AuditAction[];

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  authentication: 'Authentication',
  user: 'User account',
  business: 'Business',
  security: 'Security',
};
export const AUDIT_CATEGORIES = Object.keys(AUDIT_CATEGORY_LABELS) as AuditCategory[];

export const AUDIT_STATUS_LABELS: Record<AuditStatus, string> = {
  SUCCESS: 'Success',
  FAILED: 'Failed',
  WARNING: 'Warning',
};
export const AUDIT_STATUSES = Object.keys(AUDIT_STATUS_LABELS) as AuditStatus[];

export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  info: 'Info',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};
export const AUDIT_SEVERITIES = Object.keys(AUDIT_SEVERITY_LABELS) as AuditSeverity[];

/** Actions grouped by category, for the action filter. */
export const ACTIONS_BY_CATEGORY: Record<AuditCategory, AuditAction[]> = {
  authentication: AUDIT_ACTIONS.filter((a) => a.startsWith('auth.')),
  user: AUDIT_ACTIONS.filter((a) => a.startsWith('user.')),
  business: AUDIT_ACTIONS.filter((a) => /^(product|order|seller)\./.test(a)),
  security: AUDIT_ACTIONS.filter((a) => a.startsWith('security.')),
};

const RESOURCE_LABELS: Record<string, string> = {
  api: 'API request',
  user: 'User',
  session: 'Session',
  device: 'Device',
  order: 'Order',
  product: 'Product',
  seller: 'Seller shop',
  data_export: 'Data download',
};

/** "data_export" -> "Data download". */
export const resourceLabel = (type: string) => RESOURCE_LABELS[type] ?? type.replace(/_/g, ' ');

/** Metadata keys as words: "attemptsLeft" -> "Attempts left". */
export const metadataLabel = (key: string) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const metadataValue = (value: string | number | boolean | null) => {
  if (value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString();
  return String(value).replace(/_/g, ' ');
};
