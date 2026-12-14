import { CircleX, MessageSquareText, PackageCheck, Wallet, type LucideIcon } from 'lucide-react';
import type { CancelRole, RefundStatus } from '../../types/cancellation.ts';
import type { Order } from '../../types/order.ts';
import { REASON_LABELS, REFUND_LABELS } from '../../utils/cancellation.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';

const WHO: Record<CancelRole, string> = { customer: 'the customer', seller: 'the seller', admin: 'ShopSphere' };
/** Several refunds count as one: as far as the one that is least far. */
const SLOWEST: RefundStatus[] = ['failed', 'pending', 'processing', 'refunded'];

/**
 * Under the timeline of a cancelled order: why, whether the items are back in stock, and the refund. Nothing for
 * orders that were cancelled before this was kept.
 */
export default function CancelOutcome({ order, isMine }: { order: Order; isMine: boolean }) {
  const last = order.cancellations.at(-1);
  if (order.status !== 'cancelled' || !last) return null;

  const restored = order.cancellations.every((c) => c.stockRestoredAt);
  const refunds = order.cancellations.flatMap((c) => c.refund ?? []);
  const refund = SLOWEST.find((status) => refunds.some((r) => r.status === status));
  const steps: { icon: LucideIcon; title: string; text: string; detail?: string; waiting?: boolean }[] = [
    {
      icon: CircleX,
      title: 'Order cancelled',
      text: `By ${isMine && last.by === 'customer' ? 'you' : WHO[last.by]}`,
      detail: formatDateTime(last.at),
    },
    { icon: MessageSquareText, title: 'Reason', text: REASON_LABELS[last.reason], detail: last.description },
    {
      icon: PackageCheck,
      title: 'Stock',
      text: restored ? 'Items are back in stock' : 'Items are being put back in stock',
      detail: restored && last.stockRestoredAt ? formatDateTime(last.stockRestoredAt) : '',
      waiting: !restored,
    },
    {
      icon: Wallet,
      title: 'Refund',
      text: refund ? REFUND_LABELS[refund] : 'No refund needed',
      detail: refund ? formatPrice(refunds.reduce((sum, r) => sum + r.amount, 0)) : 'Nothing was paid',
      waiting: Boolean(refund) && refund !== 'refunded',
    },
  ];

  return (
    <ol className="cancel-outcome" aria-label="What the cancellation led to">
      {steps.map(({ icon: Icon, title, text, detail, waiting }) => (
        <li key={title} className={waiting ? 'is-waiting' : ''}>
          <Icon size={18} aria-hidden="true" />
          <div>
            <small>{title}</small>
            <strong>{text}</strong>
            {detail && <span>{detail}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}
