import { CircleCheck, CircleX, Clock3, Minus, RotateCcw } from 'lucide-react';
import type { PaymentStatus } from '../../types/order.ts';
import { PAYMENT_STATUS_LABELS } from '../../utils/orderStatus.ts';

const ICONS = { pending: Clock3, paid: CircleCheck, failed: CircleX, refunded: RotateCcw } as const;

/** Payment is separate from delivery. `cancelled`: nothing is to be paid for it any more. */
export default function PaymentPill({ status, cancelled = false }: { status: PaymentStatus; cancelled?: boolean }) {
  const nothingDue = cancelled && status === 'pending';
  const Icon = nothingDue ? Minus : ICONS[status];
  return (
    <span className={`pay-pill pay-pill--${status}`}>
      <Icon size={13} aria-hidden="true" />
      {nothingDue ? 'Nothing to pay' : status === 'pending' ? 'Unpaid' : PAYMENT_STATUS_LABELS[status]}
    </span>
  );
}
