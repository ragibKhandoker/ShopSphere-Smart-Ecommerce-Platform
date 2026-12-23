import type { PriceAnomalyType, PriceRiskLevel, PriceReviewStatus } from '@shopsphere/shared';
import { AlertOctagon, AlertTriangle, Ban, CheckCircle2, CircleHelp, Clock, Flag, MessageCircleQuestion, ShieldCheck, XCircle } from 'lucide-react';
import { formatPrice } from '../../utils/format.js';

// Shared pieces of Price Anomaly Monitoring (docs/PRICE_ANOMALY.md). Every badge says what it means in words and an
// icon, never in colour alone.

export const RISK_LABELS: Record<PriceRiskLevel, string> = { NORMAL: 'Normal', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' };

export const TYPE_LABELS: Record<PriceAnomalyType, string> = {
  NONE: 'No anomaly',
  UNUSUALLY_LOW_PRICE: 'Unusually low',
  UNUSUALLY_HIGH_PRICE: 'Unusually high',
  EXTREME_PRICE_CHANGE: 'Extreme price change',
  INVALID_PRICE: 'Invalid price',
  INSUFFICIENT_DATA: 'Not enough data',
};

export const REVIEW_LABELS: Record<PriceReviewStatus, string> = {
  pending: 'Pending price review',
  flagged: 'Flagged',
  clarification_requested: 'Clarification requested',
  approved: 'Approved',
  rejected: 'Rejected',
  false_positive: 'False positive',
  resolved: 'Resolved by seller',
};

const REVIEW_ICONS = {
  pending: Clock,
  flagged: Flag,
  clarification_requested: MessageCircleQuestion,
  approved: CheckCircle2,
  rejected: Ban,
  false_positive: XCircle,
  resolved: ShieldCheck,
} as const;

export function RiskBadge({ level, score }: { level: PriceRiskLevel; score?: number }) {
  const Icon = level === 'CRITICAL' ? AlertOctagon : level === 'HIGH' || level === 'MEDIUM' ? AlertTriangle : level === 'LOW' ? CircleHelp : CheckCircle2;
  return (
    <span className={`pa-risk is-${level.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" /> {RISK_LABELS[level]}
      {score !== undefined && <strong>{score}</strong>}
    </span>
  );
}

export function ReviewBadge({ status }: { status: PriceReviewStatus }) {
  const Icon = REVIEW_ICONS[status];
  return (
    <span className={`pa-review is-${status}`}>
      <Icon size={13} aria-hidden="true" /> {REVIEW_LABELS[status]}
    </span>
  );
}

export const money = (n: number | null | undefined) => (n === null || n === undefined ? '—' : formatPrice(Math.round(n)));

export function Deviation({ value }: { value: number | null }) {
  if (value === null) return <span className="pa-muted">—</span>;
  const rounded = Math.round(value);
  return (
    <span className={`pa-deviation ${rounded < 0 ? 'is-down' : 'is-up'}`}>
      {rounded > 0 ? '▲ +' : rounded < 0 ? '▼ ' : ''}
      {rounded}%
    </span>
  );
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
