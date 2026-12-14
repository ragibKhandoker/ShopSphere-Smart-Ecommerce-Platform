import { AlertCircle, ArrowLeft, CircleX, Lock, MapPin, PackageSearch, Phone, Wallet } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client.ts';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import FulfillmentBadge from '../../components/orders/FulfillmentBadge.tsx';
import FulfillmentTimeline from '../../components/orders/FulfillmentTimeline.tsx';
import PaymentPill from '../../components/orders/PaymentPill.tsx';
import ShipmentInfo from '../../components/orders/ShipmentInfo.tsx';
import { ItemPhoto } from '../../components/seller/orders/SellerOrderTable.tsx';
import useSellerOrderActions from '../../hooks/useSellerOrderActions.tsx';
import type { SellerOrderDetails as Details, SellerOrderEvent } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime, FULFILLMENT_LABELS, isOnTheWay, PAYMENT_LABELS } from '../../utils/orderStatus.ts';
import { nextStepLabel } from '../../utils/sellerOrders.ts';

const BY: Record<SellerOrderEvent['by'], string> = { customer: 'the customer', seller: 'your shop', admin: 'ShopSphere' };

function History({ history }: { history: SellerOrderEvent[] }) {
  return (
    <ol className="so-history">
      {[...history].reverse().map((e) => (
        <li key={`${e.status}-${e.at}`} className={e.status === 'cancelled' || e.status === 'returned' ? 'is-bad' : ''}>
          <p>
            <strong>
              {e.from ? `${FULFILLMENT_LABELS[e.from]} → ${FULFILLMENT_LABELS[e.status]}` : 'Order placed'}
            </strong>
            <span>by {BY[e.by]}</span>
          </p>
          <time dateTime={e.at}>{formatDateTime(e.at)}</time>
          {e.note && <q>{e.note}</q>}
        </li>
      ))}
    </ol>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="so-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// /seller/orders/:id: the seller's own part of one order. What other sellers sold in it isn't shown, nor
// sent by the API.
export default function SellerOrderDetails() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState<Details | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setOrder((await sellerApi.order(id)).order);
      setNotFound(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else setError(readApiError(err).message);
    }
  }, [id]);

  useEffect(() => {
    setOrder(null);
    setNotFound(false);
    load();
  }, [load]);
  useEffect(() => {
    document.title = order ? `Order #${order.orderNumber} | Seller Center` : 'Order | Seller Center';
  }, [order]);

  const { startUpdate, startCancel, dialogs } = useSellerOrderActions(setOrder, load);

  // Back to the list as it was filtered, when the visitor came from there.
  const goBack = (e: React.MouseEvent) => {
    if ((window.history.state as { idx?: number } | null)?.idx) {
      e.preventDefault();
      navigate(-1);
    }
  };
  const back = (
    <Link to="/seller/orders" className="order-back" onClick={goBack}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to orders
    </Link>
  );

  if (!order) {
    return (
      <div className="acc-stack">
        {back}
        {notFound || error ? (
          <AccountPanel title="Order details">
            {notFound ? (
              <EmptyState icon={<PackageSearch size={26} />} title="Order not found">
                There is no order with your products at this address.
              </EmptyState>
            ) : (
              <EmptyState
                icon={<AlertCircle size={26} />}
                title="Couldn’t load this order"
                action={
                  <button type="button" className="btn btn--ghost" onClick={load}>
                    Try again
                  </button>
                }
              >
                {error}
              </EmptyState>
            )}
          </AccountPanel>
        ) : (
          <div className="acc-panel order-skeleton" aria-busy="true" aria-label="Loading order">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        )}
      </div>
    );
  }

  const { deliverTo: to, cancellation, shipment } = order;
  const units = order.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="acc-stack">
      {back}

      <section className="acc-panel order-track">
        <header className="order-track__head">
          <div>
            <h1>Order #{order.orderNumber}</h1>
            <p>
              Placed on {formatDateTime(order.createdAt)} · {units} {units === 1 ? 'item' : 'items'} from your shop
            </p>
          </div>
          <div className="so-head__status">
            <FulfillmentBadge status={order.status} />
            <PaymentPill status={order.paymentStatus} cancelled={order.status === 'cancelled'} />
          </div>
        </header>
        <div className="order-track__body">
          <FulfillmentTimeline status={order.status} history={order.history} />
          {cancellation && (
            <div className="so-cancelled">
              <CircleX size={20} aria-hidden="true" />
              <div>
                <strong>
                  Cancelled by {BY[cancellation.by]} on {formatDateTime(cancellation.at)}
                </strong>
                <span>{cancellation.reason || 'No reason was given.'} The items are back in stock.</span>
              </div>
            </div>
          )}
          {shipment && <ShipmentInfo shipment={shipment} showEstimate={isOnTheWay(order.status)} />}
          {(order.nextStatuses.length > 0 || order.canCancel) && (
            <div className="so-buttons">
              {order.nextStatuses.length > 0 && (
                <button type="button" className="btn btn--primary" onClick={() => startUpdate(order)}>
                  {nextStepLabel(order)}
                </button>
              )}
              {order.canCancel && (
                <button type="button" className="btn btn--ghost admin-table__cancel" onClick={() => startCancel(order)}>
                  Cancel order
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="order-detail-grid">
        <div className="acc-stack">
          <AccountPanel title="Your products" description="Only what was bought from your shop.">
            <ul className="order-items">
              {order.items.map((item) => (
                <li key={item.productId} className="order-item">
                  <ItemPhoto image={item.image} size={72} />
                  <div className="order-item__info">
                    {item.sku && <small>SKU {item.sku}</small>}
                    <Link to={`/product/${item.productId}`}>{item.title}</Link>
                    <span>
                      {formatPrice(item.price)} × {item.quantity}
                    </span>
                  </div>
                  <strong className="order-item__total">{formatPrice(item.price * item.quantity)}</strong>
                </li>
              ))}
            </ul>
            <p className="so-total">
              <span>Subtotal of your items</span>
              <strong>{formatPrice(order.subtotal)}</strong>
            </p>
          </AccountPanel>
          <AccountPanel title="Status history" description="Every change, newest first.">
            <History history={order.history} />
          </AccountPanel>
        </div>

        <div className="acc-stack">
          <AccountPanel title="Customer">
            <div className="so-customer">
              <Avatar user={{ name: order.customerName, avatar: order.customerAvatar }} size={44} />
              <div>
                <span className="admin-table__name">{order.customerName}</span>
                <small>ShopSphere customer</small>
              </div>
            </div>
          </AccountPanel>

          <AccountPanel title="Deliver to">
            <div className="order-address">
              <MapPin size={18} aria-hidden="true" />
              <div>
                <strong>{to.fullName}</strong>
                <address>
                  {to.street && (
                    <>
                      {to.street}
                      <br />
                    </>
                  )}
                  {to.city}, {to.state} {to.postalCode}
                  <br />
                  {to.country}
                </address>
              </div>
            </div>
            {to.phone ? (
              <a href={`tel:${to.phone}`} className="so-phone">
                <Phone size={15} aria-hidden="true" /> {to.phone}
              </a>
            ) : (
              <p className="so-private">
                <Lock size={14} aria-hidden="true" /> The street and phone number are hidden once an order is finished.
              </p>
            )}
          </AccountPanel>

          <AccountPanel title="Payment">
            <Facts
              rows={[
                ['Method', PAYMENT_LABELS[order.paymentMethod]],
                ['Status', <PaymentPill key="status" status={order.paymentStatus} cancelled={order.status === 'cancelled'} />],
                ...(order.paidAt ? [['Paid on', formatDateTime(order.paidAt)] as [string, ReactNode]] : []),
              ]}
            />
            <p className="so-private">
              <Wallet size={14} aria-hidden="true" /> ShopSphere collects and confirms the payment. It can’t be changed here.
            </p>
          </AccountPanel>
        </div>
      </div>

      {dialogs}
    </div>
  );
}
