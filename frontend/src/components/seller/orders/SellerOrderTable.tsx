import { MapPin, MessageSquareWarning, NotebookPen, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { SellerOrder } from '../../../types/seller.ts';
import { formatPrice } from '../../../utils/format.js';
import { formatDateTime, PAYMENT_LABELS, unitsOf } from '../../../utils/orderStatus.ts';
import { nextStepLabel } from '../../../utils/sellerOrders.ts';
import Avatar from '../../account/Avatar.tsx';
import FulfillmentBadge from '../../orders/FulfillmentBadge.tsx';
import ItemPhoto from '../../orders/ItemPhoto.tsx';
import PaymentPill from '../../orders/PaymentPill.tsx';

interface SellerOrderTableProps {
  orders: SellerOrder[];
  loading: boolean;
  onUpdate: (order: SellerOrder) => void;
  onCancel: (order: SellerOrder) => void;
}

const SHOWN = 2;

// A table on wide screens, cards on tablets and phones (admin-table in orders.css).
export default function SellerOrderTable({ orders, loading, onUpdate, onCancel }: SellerOrderTableProps) {
  return (
    <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
      <table className="admin-table so-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Products</th>
            <th>Your amount</th>
            <th>Status</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td data-label="Order">
                <div>
                  <Link to={`/seller/orders/${o.id}`} className="admin-table__order">
                    #{o.orderNumber}
                  </Link>
                  <small>{formatDateTime(o.createdAt)}</small>
                  {o.hasNote && (
                    <Link to={`/seller/orders/${o.id}`} className="note-flag">
                      <NotebookPen size={12} aria-hidden="true" /> Customer note
                    </Link>
                  )}
                </div>
              </td>
              <td data-label="Customer">
                <div className="so-customer">
                  <Avatar user={{ name: o.customerName, avatar: o.customerAvatar }} size={34} />
                  <div>
                    <span className="admin-table__name">{o.customerName}</span>
                    {o.customerEmail && (
                      <small className="so-customer__email" title={o.customerEmail}>
                        {o.customerEmail}
                      </small>
                    )}
                    {o.city && (
                      <small>
                        <MapPin size={11} aria-hidden="true" /> {o.city}
                      </small>
                    )}
                  </div>
                </div>
              </td>
              <td data-label="Products">
                <ul className="so-items">
                  {o.items.slice(0, SHOWN).map((i) => (
                    <li key={i.productId}>
                      <ItemPhoto image={i.image} size={38} />
                      <div>
                        <span title={i.title}>{i.title}</span>
                        <small>
                          {formatPrice(i.price)} × {unitsOf(i)}
                          {o.status !== 'cancelled' && i.cancelledQuantity > 0 && (
                            <em className="cancelled-note">{i.cancelledQuantity === i.quantity ? 'cancelled' : `${i.cancelledQuantity} cancelled`}</em>
                          )}
                        </small>
                      </div>
                    </li>
                  ))}
                  {o.items.length > SHOWN && (
                    <li className="so-items__more">
                      <Link to={`/seller/orders/${o.id}`}>+{o.items.length - SHOWN} more</Link>
                    </li>
                  )}
                </ul>
              </td>
              <td data-label="Your amount">
                <div className="so-amount">
                  <strong>{formatPrice(o.subtotal)}</strong>
                  <PaymentPill status={o.paymentStatus} cancelled={o.status === 'cancelled'} />
                  <small>{PAYMENT_LABELS[o.paymentMethod]}</small>
                </div>
              </td>
              <td data-label="Status">
                <div className="so-status">
                  <FulfillmentBadge status={o.status} />
                  <small>{formatDateTime(o.statusAt)}</small>
                  {o.cancelRequested && (
                    <Link to={`/seller/orders/${o.id}`} className="request-flag">
                      <MessageSquareWarning size={13} aria-hidden="true" /> Wants to cancel
                    </Link>
                  )}
                  {o.codHold && (
                    <span className="request-flag" title="ShopSphere is confirming this cash on delivery order. Don’t prepare it yet.">
                      <ShieldCheck size={13} aria-hidden="true" /> Awaiting COD check
                    </span>
                  )}
                </div>
              </td>
              <td className="so-actions">
                {o.nextStatuses.length > 0 && (
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => onUpdate(o)}>
                    {nextStepLabel(o)}
                  </button>
                )}
                <Link to={`/seller/orders/${o.id}`} className="btn btn--ghost btn--sm" aria-label={`View details of order ${o.orderNumber}`}>
                  View details
                </Link>
                {o.canCancel && (
                  <button type="button" className="so-actions__cancel" onClick={() => onCancel(o)} aria-label={`Cancel order ${o.orderNumber}`}>
                    Cancel order
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
