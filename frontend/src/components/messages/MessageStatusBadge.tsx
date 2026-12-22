import type { AdminMessageStatus, DeliveryStatus } from '../../types/adminMessage.ts';
import { DELIVERY_LABELS, STATUS_LABELS } from '../../utils/adminMessages.ts';

/** A message's status, in the campaign badge style. */
export default function MessageStatusBadge({ status }: { status: AdminMessageStatus }) {
  return (
    <span className={`cbadge mbadge--${status}`}>
      {status === 'sending' && <span className="live-dot" aria-hidden="true" />}
      {STATUS_LABELS[status]}
    </span>
  );
}

/** One delivery's status. */
export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  return <span className={`cbadge dbadge--${status}`}>{DELIVERY_LABELS[status]}</span>;
}
