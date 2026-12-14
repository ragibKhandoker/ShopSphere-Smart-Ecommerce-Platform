import type { Order } from '../../types/order.ts';
import { onlySellerPart } from '../../utils/orderStatus.ts';
import FulfillmentBadge from './FulfillmentBadge.tsx';
import OrderStatusBadge from './OrderStatusBadge.tsx';

/** How far an order is, for the customer: the seller's own step ("Confirmed") when one seller sends all of it. */
export default function OrderProgress({ order }: { order: Pick<Order, 'status' | 'fulfillments'> }) {
  const part = onlySellerPart(order);
  return part ? <FulfillmentBadge status={part.status} /> : <OrderStatusBadge status={order.status} />;
}

/** The step of each package, when several sellers send one. */
export function PackageProgress({ order }: { order: Pick<Order, 'fulfillments'> }) {
  if (order.fulfillments.length < 2) return null;
  return (
    <ul className="order-card__parts" aria-label="Packages">
      {order.fulfillments.map((part) => (
        <li key={part.id}>
          <span>{part.shopName || 'ShopSphere'}</span>
          <FulfillmentBadge status={part.status} />
        </li>
      ))}
    </ul>
  );
}
