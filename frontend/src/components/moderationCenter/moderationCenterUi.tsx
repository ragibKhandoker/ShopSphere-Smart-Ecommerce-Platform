import type {
  AiCheckState,
  AiFindingType,
  ModerationFinalDecision,
  ModerationJobPriority,
  ModerationJobStatus,
  ModerationJobType,
  ModerationReviewAction,
  ModerationRiskLevel,
} from '@shopsphere/shared';
import { AlertOctagon, AlertTriangle, Ban, CheckCircle2, CircleHelp, Clock, Loader2, RotateCcw, XCircle } from 'lucide-react';

// Shared pieces of the AI Product Moderation Center (docs/AI_MODERATION_QUEUE.md). Every badge carries its meaning in
// words and an icon, never in colour alone.

export const JOB_STATUS_LABELS: Record<ModerationJobStatus, string> = {
  QUEUED: 'Queued',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  RETRYING: 'Retrying',
  CANCELLED: 'Cancelled',
};

export const JOB_TYPE_LABELS: Record<ModerationJobType, string> = {
  create: 'New listing',
  update: 'Edit',
  resubmit: 'Resubmission',
  reanalyze: 'Re-analysis',
  retry: 'Retry',
};

export const PRIORITY_LABELS: Record<ModerationJobPriority, string> = { high: 'High', normal: 'Normal', low: 'Low' };

export const RISK_LABELS: Record<ModerationRiskLevel, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' };

export const DECISION_LABELS: Record<ModerationFinalDecision, string> = {
  AUTO_APPROVED: 'Auto-approved',
  PENDING_ADMIN_REVIEW: 'Pending admin review',
  CHANGES_REQUIRED: 'Changes required',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
};

export const AI_STATE_LABELS: Record<AiCheckState, string> = {
  ok: 'Reviewed',
  cached: 'Reused earlier review',
  failed: 'Failed',
  refused: 'Declined by the model',
  not_used: 'Not configured',
  skipped: 'Not needed',
};

export const FINDING_LABELS: Record<AiFindingType, string> = {
  prohibited_item: 'Prohibited item',
  counterfeit: 'Counterfeit',
  misleading_claim: 'Misleading claim',
  unsafe_product: 'Unsafe product',
  adult_content: 'Adult content',
  hate_or_abuse: 'Hate / abuse',
  spam: 'Spam',
  off_platform_contact: 'Off-platform contact',
  category_mismatch: 'Category mismatch',
  image_mismatch: 'Photo mismatch',
  other: 'Other',
};

export const REVIEW_LABELS: Record<ModerationReviewAction, string> = {
  approve: 'Approve',
  reject: 'Reject',
  request_changes: 'Request changes',
  request_evidence: 'Request evidence',
  false_positive: 'False positive',
  suspend: 'Suspend',
  note: 'Add note',
};

export const SIGNAL_LABELS = { rules: 'Rules', ai: 'AI review', photos: 'Copied photos', price: 'Price' } as const;

const JOB_ICONS = { QUEUED: Clock, PROCESSING: Loader2, COMPLETED: CheckCircle2, FAILED: XCircle, RETRYING: RotateCcw, CANCELLED: Ban } as const;

export function JobStatusBadge({ status }: { status: ModerationJobStatus }) {
  const Icon = JOB_ICONS[status];
  return (
    <span className={`mc-job is-${status.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" className={status === 'PROCESSING' ? 'spin' : undefined} /> {JOB_STATUS_LABELS[status]}
    </span>
  );
}

export function RiskBadge({ level, score }: { level: ModerationRiskLevel | null; score?: number | null }) {
  if (!level) return <span className="mod-muted">—</span>;
  const Icon = level === 'CRITICAL' ? AlertOctagon : level === 'HIGH' || level === 'MEDIUM' ? AlertTriangle : CircleHelp;
  return (
    <span className={`pa-risk is-${level.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" /> {RISK_LABELS[level]}
      {score !== undefined && score !== null && <strong>{score}</strong>}
    </span>
  );
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const duration = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000);
  return m < 60 ? `${m} min ${Math.round((ms % 60_000) / 1000)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** "3 min ago", "2 h ago". */
export const ago = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ago`;
  return `${Math.floor(ms / 86_400_000)} d ago`;
};

export const usd = (n: number) => (n === 0 ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
