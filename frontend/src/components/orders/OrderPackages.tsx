import { ChevronDown, Store } from 'lucide-react';
import type { Fulfillment, Order } from '../../types/order.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import { isOnTheWay, itemsOf, unitsOf } from '../../utils/orderStatus.ts';
import AccountPanel from '../account/AccountPanel.tsx';
import FulfillmentBadge from './FulfillmentBadge.tsx';
import FulfillmentTimeline from './FulfillmentTimeline.tsx';
import ShipmentInfo from './ShipmentInfo.tsx';

function Package({ order, part }: { order: Order; part: Fulfillment }) {
  return (
    <li className="order-package">
      <header>
        <Store size={18} aria-hidden="true" />
        <div>
          <strong>{part.shopName || 'ShopSphere'}</strong>
          <small>{formatPrice(part.subtotal)}</small>
        </div>
        <FulfillmentBadge status={part.status} />
      </header>
      <ul className="order-package__items">
        {itemsOf(order, part).map((item) => (
          <li key={item.product}>
            <img {...fixedImg(item.image, 44)} alt="" loading="lazy" decoding="async" />
            <span>{item.title}</span>
            {part.status !== 'cancelled' && item.cancelledQuantity > 0 && (
              <em className="cancelled-note">{item.cancelledQuantity === item.quantity ? 'Cancelled' : `${item.cancelledQuantity} cancelled`}</em>
            )}
            <small>× {unitsOf(item)}</small>
          </li>
        ))}
      </ul>
      {part.cancelReason && (
        <p className="order-package__reason">
          <strong>Why it was cancelled:</strong> {part.cancelReason}
        </p>
      )}
      {part.shipment && <ShipmentInfo shipment={part.shipment} showEstimate={isOnTheWay(part.status)} />}
      <details>
        <summary>
          Show progress <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <FulfillmentTimeline status={part.status} history={part.statusHistory} />
      </details>
    </li>
  );
}

/** An order of several sellers comes in several packages, each with its own status. */
export default function OrderPackages({ order }: { order: Order }) {
  return (
    <AccountPanel title={`Packages (${order.fulfillments.length})`} description="Each seller sends their items separately, so they can arrive on different days.">
      <ul className="order-packages">
        {order.fulfillments.map((part) => (
          <Package key={part.id} order={order} part={part} />
        ))}
      </ul>
    </AccountPanel>
  );
}
