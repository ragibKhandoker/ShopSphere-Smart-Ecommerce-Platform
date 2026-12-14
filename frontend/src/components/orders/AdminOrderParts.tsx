import { Loader2, MessageSquareWarning } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Fulfillment, Order } from '../../types/order.ts';
import { formatPrice } from '../../utils/format.js';
import { adminLines } from '../../utils/cancellation.ts';
import { itemCount, itemsOf, nextForPart, type AdminStep } from '../../utils/orderStatus.ts';
import FulfillmentBadge from './FulfillmentBadge.tsx';

const ACTION_LABELS: Record<AdminStep, string> = {
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  delivery_failed: 'Delivery failed',
};

/** The customer asked to cancel; until that is answered nothing moves. */
export function RequestFlag({ part }: { part: Fulfillment }) {
  if (part.cancelRequest?.status !== 'open') return null;
  return (
    <Link to="/admin/cancellations?tab=requests" className="request-flag">
      <MessageSquareWarning size={13} aria-hidden="true" /> Wants to cancel
    </Link>
  );
}

interface PartStepsProps {
  steps: AdminStep[];
  busy?: boolean;
  disabled: boolean;
  onStep: (status: AdminStep) => void;
  /** Left out when there is nothing to cancel. */
  onCancel?: () => void;
}

/** A button for each status that can come next, and one to cancel. */
export function PartSteps({ steps, busy = false, disabled, onStep, onCancel }: PartStepsProps) {
  return (
    <>
      {steps.map((s) => (
        <button key={s} type="button" className={`btn btn--sm ${s === 'delivery_failed' ? 'btn--ghost' : 'btn--primary'}`} onClick={() => onStep(s)} disabled={disabled}>
          {busy && s !== 'delivery_failed' && <Loader2 size={14} className="spin" />}
          {ACTION_LABELS[s]}
        </button>
      ))}
      {onCancel && (
        <button type="button" className="btn btn--sm btn--ghost admin-table__cancel" onClick={onCancel} disabled={disabled}>
          Cancel…
        </button>
      )}
    </>
  );
}

interface AdminOrderPartsProps {
  order: Order;
  disabled: boolean;
  onStep: (part: Fulfillment, status: AdminStep) => void;
  onCancel: (part: Fulfillment) => void;
}

/** Under an order of several sellers: each one's part, which can be moved along by itself. */
export default function AdminOrderParts({ order, disabled, onStep, onCancel }: AdminOrderPartsProps) {
  return (
    <tr className="admin-parts">
      <td colSpan={6}>
        <ul aria-label={`Parts of order ${order.orderNumber}`}>
          {order.fulfillments.map((part) => {
            const units = itemCount({ items: itemsOf(order, part) });
            return (
              <li key={part.id}>
                <div>
                  <strong>{part.shopName || 'ShopSphere'}</strong>
                  <small>
                    {units} {units === 1 ? 'item' : 'items'} · {formatPrice(part.subtotal)}
                  </small>
                </div>
                <RequestFlag part={part} />
                <FulfillmentBadge status={part.status} />
                <div className="admin-parts__buttons">
                  <PartSteps steps={nextForPart(part.status)} disabled={disabled} onStep={(s) => onStep(part, s)} onCancel={adminLines(order, part.id).length ? () => onCancel(part) : undefined} />
                </div>
              </li>
            );
          })}
        </ul>
      </td>
    </tr>
  );
}
