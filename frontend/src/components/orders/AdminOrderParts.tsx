import { Loader2 } from 'lucide-react';
import type { Fulfillment, Order, OrderStatus } from '../../types/order.ts';
import { formatPrice } from '../../utils/format.js';
import { itemCount, itemsOf, nextForPart } from '../../utils/orderStatus.ts';
import FulfillmentBadge from './FulfillmentBadge.tsx';

const ACTION_LABELS: Record<OrderStatus, string> = {
  placed: 'Mark placed',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  cancelled: 'Cancel',
};

interface PartStepsProps {
  steps: OrderStatus[];
  busy?: boolean;
  disabled: boolean;
  onStep: (status: OrderStatus) => void;
}

/** A button for each status that can come next. */
export function PartSteps({ steps, busy = false, disabled, onStep }: PartStepsProps) {
  return steps.map((s) => (
    <button
      key={s}
      type="button"
      className={`btn btn--sm ${s === 'cancelled' ? 'btn--ghost admin-table__cancel' : 'btn--primary'}`}
      onClick={() => onStep(s)}
      disabled={disabled}
    >
      {busy && s !== 'cancelled' && <Loader2 size={14} className="spin" />}
      {ACTION_LABELS[s]}
    </button>
  ));
}

interface AdminOrderPartsProps {
  order: Order;
  disabled: boolean;
  onStep: (part: Fulfillment, status: OrderStatus) => void;
}

/** Under an order of several sellers: each one's part, which can be moved along by itself. */
export default function AdminOrderParts({ order, disabled, onStep }: AdminOrderPartsProps) {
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
                <FulfillmentBadge status={part.status} />
                <div className="admin-parts__buttons">
                  <PartSteps steps={nextForPart(part.status)} disabled={disabled} onStep={(s) => onStep(part, s)} />
                </div>
              </li>
            );
          })}
        </ul>
      </td>
    </tr>
  );
}
