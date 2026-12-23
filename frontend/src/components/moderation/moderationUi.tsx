import type { ModerationAction, ModerationAuditAction, ModerationCategory, ModerationSeverity, ModerationStatus } from '@shopsphere/shared';
import { Ban, CheckCircle2, CirclePause, Clock, Flag, Hourglass, Loader2, PencilLine } from 'lucide-react';

// Shared pieces of listing moderation (docs/LISTING_MODERATION.md): labels and badges. Every badge carries its
// meaning in words and an icon, never in colour alone.

export const STATUS_LABELS: Record<ModerationStatus, string> = {
  checking: 'Being checked',
  approved: 'Approved',
  flagged: 'Flagged',
  pending_review: 'Pending review',
  rejected: 'Rejected',
  changes_requested: 'Changes requested',
  suspended: 'Suspended',
};

export const CATEGORY_LABELS: Record<ModerationCategory, string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  banned: 'Banned item',
  restricted: 'Restricted item',
  misleading: 'Misleading',
  fraud: 'Fraud risk',
  duplicate: 'Duplicate',
  manipulation: 'Manipulated info',
};

export const SEVERITY_LABELS: Record<ModerationSeverity, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };

export const ACTION_LABELS: Record<ModerationAction, string> = { allow: 'Warn only', flag: 'Flag', review: 'Send to review', reject: 'Reject' };

export const AUDIT_LABELS: Record<ModerationAuditAction, string> = {
  auto_decision: 'Automatic check',
  approve: 'Approved by admin',
  reject: 'Rejected by admin',
  request_changes: 'Changes requested',
  escalate: 'Escalated',
  resubmit: 'Edited and resubmitted',
  provider_failed: 'AI provider unavailable',
  rule_created: 'Rule created',
  rule_updated: 'Rule updated',
  rule_deleted: 'Rule deleted',
  rule_archived: 'Rule archived',
  photo_authorized: 'Photo approved as shared',
  photo_false_positive: 'Photo match: false positive',
  photo_flagged: 'Photo match flagged',
  photo_confirmed: 'Copied photo confirmed',
  photo_whitelisted: 'Photo whitelisted',
  job_retried: 'Check retried',
  job_cancelled: 'Check cancelled',
  job_failed: 'Check failed',
  reanalyzed: 'Re-analyzed',
  suspend: 'Suspended by admin',
  evidence_requested: 'Evidence requested',
  false_positive: 'Marked false positive',
  note: 'Admin note',
};

const STATUS_ICONS = {
  checking: Loader2,
  approved: CheckCircle2,
  flagged: Flag,
  pending_review: Hourglass,
  rejected: Ban,
  changes_requested: PencilLine,
  suspended: CirclePause,
} as const;

export function ModerationStatusBadge({ status }: { status: ModerationStatus }) {
  const Icon = STATUS_ICONS[status] ?? Clock;
  return (
    <span className={`mod-status is-${status}`}>
      <Icon size={13} aria-hidden="true" className={status === 'checking' ? 'spin' : undefined} /> {STATUS_LABELS[status]}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: ModerationSeverity | null }) {
  if (!severity) return <span className="mod-muted">—</span>;
  return <span className={`mod-severity is-${severity}`}>{SEVERITY_LABELS[severity]}</span>;
}

export function CategoryChips({ categories }: { categories: ModerationCategory[] }) {
  if (!categories.length) return <span className="mod-muted">None</span>;
  return (
    <span className="mod-chips">
      {categories.map((c) => (
        <span key={c} className={`mod-chip is-${c}`}>
          {CATEGORY_LABELS[c]}
        </span>
      ))}
    </span>
  );
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const pct = (n: number | null | undefined, digits = 1) => (n === null || n === undefined ? '—' : `${(n * 100).toFixed(digits)}%`);
