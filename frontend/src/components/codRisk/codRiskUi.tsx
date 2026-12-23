import type { CodRecommendedAction, CodReviewAction, CodRiskLevel, CodRiskStatus, CodSignalCategory, ContactAttemptResult } from '@shopsphere/shared';
import { AlertOctagon, AlertTriangle, Ban, CheckCircle2, CircleHelp, Clock, ShieldQuestion, XCircle } from 'lucide-react';

// Shared pieces of COD Fraud & Risk Monitoring (docs/COD_RISK.md). Every badge says what it means in words and with an
// icon, never in colour alone.

export const LEVEL_LABELS: Record<CodRiskLevel, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' };

export const STATUS_LABELS: Record<CodRiskStatus, string> = {
  PENDING_REVIEW: 'Pending review',
  VERIFICATION_REQUIRED: 'Verification required',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  FALSE_POSITIVE: 'False positive',
};

export const ACTION_LABELS: Record<CodRecommendedAction, string> = {
  ALLOW: 'Allow',
  ALLOW_WITH_CONFIRMATION: 'Allow, ask to confirm',
  REQUIRE_PHONE_VERIFICATION: 'Require phone code',
  HOLD_FOR_REVIEW: 'Hold for review',
};

export const CATEGORY_LABELS: Record<CodSignalCategory, string> = {
  cancellation: 'Cancellations',
  unreachable: 'Unreachable phone',
  failedDelivery: 'Failed deliveries',
  frequency: 'Order frequency',
  unverifiedPhone: 'Unverified phone',
  recentBehavior: 'Recent behaviour',
};

/** The maximum of each category with the default settings, for the bars. */
export const CATEGORY_MAX: Record<CodSignalCategory, number> = { cancellation: 25, unreachable: 20, failedDelivery: 20, frequency: 15, unverifiedPhone: 10, recentBehavior: 10 };

export const CONTACT_LABELS: Record<ContactAttemptResult, string> = {
  ANSWERED: 'Answered',
  NO_ANSWER: 'No answer',
  SWITCHED_OFF: 'Switched off',
  UNREACHABLE: 'Unreachable',
  INVALID_NUMBER: 'Invalid number',
  WRONG_NUMBER: 'Wrong number',
  CUSTOMER_REQUESTED_CALLBACK: 'Asked to call back',
};

export const HISTORY_LABELS: Record<CodReviewAction | 'phone_verified' | 'otp_locked' | 'confirmed' | 'reanalyzed', string> = {
  approve: 'Approved',
  reject: 'Rejected',
  request_phone_verification: 'Phone verification requested',
  request_confirmation: 'Confirmation requested',
  false_positive: 'Marked as false positive',
  note: 'Note',
  override: 'Risk level overridden',
  phone_verified: 'Customer verified the phone',
  otp_locked: 'Too many wrong codes',
  confirmed: 'Customer confirmed the order',
  reanalyzed: 'Analysed again',
};

export function LevelBadge({ level, score }: { level: CodRiskLevel; score?: number }) {
  const Icon = level === 'CRITICAL' ? AlertOctagon : level === 'HIGH' || level === 'MEDIUM' ? AlertTriangle : CircleHelp;
  return (
    <span className={`pa-risk is-${level.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" /> {LEVEL_LABELS[level]}
      {score !== undefined && <strong>{score}</strong>}
    </span>
  );
}

const STATUS_ICONS = {
  PENDING_REVIEW: Clock,
  VERIFICATION_REQUIRED: ShieldQuestion,
  APPROVED: CheckCircle2,
  REJECTED: Ban,
  FALSE_POSITIVE: XCircle,
} as const;

export function StatusBadge({ status }: { status: CodRiskStatus }) {
  const Icon = STATUS_ICONS[status];
  return (
    <span className={`cod-status is-${status.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" /> {STATUS_LABELS[status]}
    </span>
  );
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const percent = (rate: number) => `${Math.round(rate * 100)} %`;
