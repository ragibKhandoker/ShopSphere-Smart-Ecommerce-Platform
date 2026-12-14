import { CircleCheck, CircleX, Clock3, LoaderCircle } from 'lucide-react';
import type { RefundStatus } from '../../types/cancellation.ts';
import { REFUND_LABELS } from '../../utils/cancellation.ts';

const LOOK = {
  pending: { icon: Clock3, tone: 'pending' },
  processing: { icon: LoaderCircle, tone: 'refunded' },
  refunded: { icon: CircleCheck, tone: 'paid' },
  failed: { icon: CircleX, tone: 'failed' },
} as const;

/** How far the refund of a cancellation is. null: nothing was paid. */
export default function RefundPill({ status }: { status: RefundStatus | null }) {
  if (!status) return <span className="pay-pill pay-pill--pending">No refund needed</span>;
  const { icon: Icon, tone } = LOOK[status];
  return (
    <span className={`pay-pill pay-pill--${tone}`}>
      <Icon size={13} aria-hidden="true" /> {REFUND_LABELS[status]}
    </span>
  );
}
