import type { ChatFlagSeverity, ChatFlagStatus } from '@shopsphere/shared';
import { AlertCircle, AlertOctagon, AlertTriangle, ArrowUpRight, CheckCircle2, CircleDot, Eye, Info, Loader2, LockKeyhole, XCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { FLAG_STATUS_LABELS, SEVERITY_LABELS } from '../../utils/flaggedChats.ts';

// Badges and states shared by the pages of flagged chats. Always an icon and a word, never colour alone.

const SEVERITY_ICONS: Record<ChatFlagSeverity, LucideIcon> = { low: Info, medium: AlertCircle, high: AlertTriangle, critical: AlertOctagon };
export function SeverityBadge({ severity }: { severity: ChatFlagSeverity }) {
  const Icon = SEVERITY_ICONS[severity];
  return (
    <span className={`fc-badge fc-severity is-${severity}`}>
      <Icon size={13} aria-hidden="true" /> {SEVERITY_LABELS[severity]}
    </span>
  );
}

const STATUS_ICONS: Record<ChatFlagStatus, LucideIcon> = { new: CircleDot, under_review: Eye, escalated: ArrowUpRight, resolved: CheckCircle2, dismissed: XCircle };
export function FlagStatusBadge({ status }: { status: ChatFlagStatus }) {
  const Icon = STATUS_ICONS[status];
  return (
    <span className={`fc-badge fc-status is-${status}`}>
      <Icon size={13} aria-hidden="true" /> {FLAG_STATUS_LABELS[status]}
    </span>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="hlp-admin-error" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <span>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="hlp-admin-skeleton" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

export function NoAccess({ children }: { children?: ReactNode }) {
  return (
    <div className="mod-empty" role="alert">
      <LockKeyhole size={28} aria-hidden="true" />
      <strong>You don’t have access to flagged conversations</strong>
      <p>{children ?? 'They can contain private details, so only some admins may open them. Ask a super admin if you need access.'}</p>
    </div>
  );
}

export const Busy = ({ when }: { when: boolean }) => (when ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null);
