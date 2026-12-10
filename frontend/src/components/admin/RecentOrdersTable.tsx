import { ArrowRight, CircleCheck, Clock3, RotateCcw, ShoppingBag } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RecentOrder } from '../../types/dashboard.ts';
import type { PaymentStatus } from '../../types/order.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime, PAYMENT_STATUS_LABELS } from '../../utils/orderStatus.ts';
import OrderStatusBadge from '../orders/OrderStatusBadge.tsx';

const PAY_ICONS = { paid: CircleCheck, pending: Clock3, refunded: RotateCcw } as const;

function PaymentPill({ status }: { status: PaymentStatus }) {
  const Icon = PAY_ICONS[status];
  return (
    <span className={`pay-pill pay-pill--${status}`}>
      <Icon size={13} aria-hidden="true" />
      {status === 'pending' ? 'Unpaid' : PAYMENT_STATUS_LABELS[status]}
    </span>
  );
}

// Latest orders across the store, newest first. Shows the customer's name only (no contact details).
export default function RecentOrdersTable({ orders }: { orders: RecentOrder[] }) {
  if (!orders.length) {
    return (
      <div className="dash-chart__empty dash-chart__empty--static">
        <ShoppingBag size={22} aria-hidden="true" />
        <strong>No orders yet</strong>
        <span>Orders appear here as soon as customers check out.</span>
      </div>
    );
  }

  return (
    <div className="admin-table-wrap dash-orders">
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">Order ID</th>
            <th scope="col">Customer</th>
            <th scope="col">Date</th>
            <th scope="col">Total</th>
            <th scope="col">Payment</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td data-label="Order ID">
                <Link to={`/my-orders/${o.id}`} className="admin-table__order">
                  #{o.orderNumber}
                </Link>
              </td>
              <td data-label="Customer">
                <span className="admin-table__name">{o.customerName}</span>
                <small>
                  {o.itemCount} item{o.itemCount === 1 ? '' : 's'}
                </small>
              </td>
              <td data-label="Date">
                <span className="dash-orders__date">{formatDateTime(o.createdAt)}</span>
              </td>
              <td data-label="Total">
                <strong className="dash-orders__total">{formatPrice(o.total)}</strong>
              </td>
              <td data-label="Payment">
                <PaymentPill status={o.paymentStatus} />
              </td>
              <td data-label="Status">
                <OrderStatusBadge status={o.status} />
              </td>
              <td className="admin-table__actions">
                <Link to={`/my-orders/${o.id}`} className="btn btn--ghost btn--sm">
                  View details <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
