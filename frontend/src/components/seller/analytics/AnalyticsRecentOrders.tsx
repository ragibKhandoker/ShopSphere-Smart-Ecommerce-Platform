import { ArrowRight, ClipboardList } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AnalyticsRecentOrder } from '../../../types/analytics.ts';
import { formatPrice } from '../../../utils/format.js';
import { formatDate } from '../../../utils/orderStatus.ts';
import FulfillmentBadge from '../../orders/FulfillmentBadge.tsx';
import PaymentPill from '../../orders/PaymentPill.tsx';

// Latest orders of the period with the shop's products. The amount is the shop's own part, never the customer's
// whole order, and no customer details are shown.
export default function AnalyticsRecentOrders({ orders }: { orders: AnalyticsRecentOrder[] }) {
  if (!orders.length) {
    return (
      <div className="sa-empty">
        <ClipboardList size={22} aria-hidden="true" />
        <strong>No orders in this period</strong>
        <span>New orders of your products show up here.</span>
      </div>
    );
  }
  return (
    <div className="dash-table-wrap sa-table-wrap">
      <table className="dash-table sa-orders">
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Products</th>
            <th scope="col">Your amount</th>
            <th scope="col">Status</th>
            <th scope="col">Payment</th>
            <th scope="col">
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => {
            const undone = o.status === 'cancelled' || o.status === 'returned';
            const more = o.itemCount - o.items.reduce((n, i) => n + i.quantity, 0);
            return (
              <tr key={o.id}>
                <th scope="row">
                  #{o.orderNumber}
                  <small>{formatDate(o.createdAt)}</small>
                </th>
                <td>
                  <span className="sa-order-items">
                    <span className="sa-order-items__pics" aria-hidden="true">
                      {o.items.map((i, k) => (i.image ? <img key={k} src={i.image} alt="" width={28} height={28} loading="lazy" /> : null))}
                    </span>
                    <span className="sa-order-items__text" title={o.items.map((i) => `${i.quantity} × ${i.title}`).join(', ')}>
                      {o.items[0] ? `${o.items[0].quantity} × ${o.items[0].title}` : ''}
                      {o.items.length > 1 || more > 0 ? <small> + {o.itemCount - (o.items[0]?.quantity ?? 0)} more</small> : null}
                    </span>
                  </span>
                </td>
                <td className={undone ? 'sa-struck' : ''}>{formatPrice(o.amount)}</td>
                <td>
                  <FulfillmentBadge status={o.status} />
                </td>
                <td>
                  <PaymentPill status={o.paymentStatus} cancelled={undone} />
                </td>
                <td>
                  <Link to={`/seller/orders/${o.id}`} className="acc-link" aria-label={`View details of order ${o.orderNumber}`}>
                    View <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
