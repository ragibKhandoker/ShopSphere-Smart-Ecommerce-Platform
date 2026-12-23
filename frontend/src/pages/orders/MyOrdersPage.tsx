import { AlertCircle, ChevronRight, Loader2, Package, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ordersApi } from '../../api/ordersApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import OrderProgress, { PackageProgress } from '../../components/orders/OrderProgress.tsx';
import PartlyCancelled from '../../components/orders/PartlyCancelled.tsx';
import type { Order } from '../../types/order.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import { FULFILLMENT_MESSAGES, PAYMENT_LABELS, formatDate, itemCount, onlySellerPart, statusMessage, unitsOf } from '../../utils/orderStatus.ts';

const PAGE_SIZE = 10;
const THUMBS = 4;

function OrderCard({ order }: { order: Order }) {
  const count = itemCount(order);
  const extra = order.items.length - THUMBS;
  const part = onlySellerPart(order);
  return (
    <li className={`order-card order-card--${order.status}`}>
      <div className="order-card__head">
        <div className="order-card__meta">
          <div>
            <small>Order</small>
            <strong>#{order.orderNumber}</strong>
          </div>
          <div>
            <small>Placed on</small>
            <span>{formatDate(order.createdAt)}</span>
          </div>
          <div>
            <small>Total</small>
            <span className="order-card__total">{formatPrice(order.total)}</span>
          </div>
          <div className="order-card__pay">
            <small>Payment</small>
            <span>{PAYMENT_LABELS[order.paymentMethod]}</span>
          </div>
        </div>
        <div className="order-card__badges">
          {order.partiallyCancelled && <PartlyCancelled />}
          {(order.codVerification?.state === 'phone' || order.codVerification?.state === 'confirmation') && order.status === 'placed' && (
            <span className="order-badge cod-badge">
              <ShieldCheck size={14} aria-hidden="true" />
              {order.codVerification.state === 'phone' ? 'Verify your phone' : 'Please confirm'}
            </span>
          )}
          {order.codVerification?.state === 'review' && order.status === 'placed' && (
            <span className="order-badge cod-badge cod-badge--wait">
              <ShieldCheck size={14} aria-hidden="true" />
              Awaiting verification
            </span>
          )}
          <OrderProgress order={order} />
        </div>
      </div>

      <div className="order-card__body">
        <ul className="order-card__thumbs" aria-label={`${count} ${count === 1 ? 'item' : 'items'}`}>
          {order.items.slice(0, THUMBS).map((item) => (
            <li key={item.product} title={`${item.title} × ${unitsOf(item)}`} className={order.partiallyCancelled && item.cancelledQuantity === item.quantity ? 'is-cancelled' : ''}>
              <img {...fixedImg(item.image, 64)} alt="" loading="lazy" decoding="async" />
              {unitsOf(item) > 1 && <span>×{unitsOf(item)}</span>}
            </li>
          ))}
          {extra > 0 && <li className="order-card__more">+{extra}</li>}
        </ul>
        <div className="order-card__summary">
          <p title={order.items.map((i) => i.title).join(', ')}>
            {order.items[0].title}
            {order.items.length > 1 && ` and ${order.items.length - 1} more`}
          </p>
          <small>
            {count} {count === 1 ? 'item' : 'items'} · {part && !order.partiallyCancelled ? FULFILLMENT_MESSAGES[part.status] : statusMessage(order)}
          </small>
        </div>
        {order.fulfillments.some((f) => f.customerCancel === 'cancel') && (
          <Link to={`/my-orders/${order.id}?cancel=1`} className="order-card__cancel" aria-label={`Cancel order ${order.orderNumber}`}>
            Cancel order
          </Link>
        )}
        <Link to={`/my-orders/${order.id}`} className="btn btn--ghost btn--sm order-card__btn">
          {order.status === 'delivered' || order.status === 'cancelled' ? 'View details' : 'Track order'}
          <ChevronRight size={16} />
        </Link>
      </div>
      <PackageProgress order={order} />
    </li>
  );
}

function OrdersSkeleton() {
  return (
    <ul className="order-list" aria-busy="true" aria-label="Loading orders">
      {[0, 1, 2].map((i) => (
        <li key={i} className="order-card order-card--skeleton">
          <span className="skeleton" />
        </li>
      ))}
    </ul>
  );
}

// /my-orders: the signed-in customer's orders, newest first, from GET /api/v1/orders/my-orders.
export default function MyOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (nextPage: number) => {
    setError('');
    if (nextPage === 1) setLoading(true);
    else setLoadingMore(true);
    try {
      const res = await ordersApi.mine(nextPage, PAGE_SIZE);
      setOrders((prev) => (nextPage === 1 ? res.orders : [...prev, ...res.orders]));
      setTotal(res.total);
      setPage(res.page);
      setPages(res.pages);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'My orders | ShopSphere';
    load(1);
  }, [load]);

  return (
    <AccountPanel
      title="My orders"
      description={
        total > 0 ? `${total} ${total === 1 ? 'order' : 'orders'} · track deliveries and see what you bought` : 'Track deliveries and see everything you’ve bought.'
      }
    >
      {loading ? (
        <OrdersSkeleton />
      ) : error && orders.length === 0 ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your orders"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => load(1)}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<Package size={26} />}
          title="You haven’t placed any orders yet"
          action={
            <Link to="/shop" className="btn btn--primary">
              Continue shopping
            </Link>
          }
        >
          Once you check out, your orders and their delivery status will show up here.
        </EmptyState>
      ) : (
        <>
          <ul className="order-list">
            {orders.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </ul>
          {error && (
            <p className="form-alert" role="alert">
              <AlertCircle size={18} /> {error}
            </p>
          )}
          {page < pages && (
            <div className="order-list__more">
              <button type="button" className="btn btn--ghost" onClick={() => load(page + 1)} disabled={loadingMore}>
                {loadingMore && <Loader2 size={16} className="spin" />}
                {loadingMore ? 'Loading…' : `Show more orders (${total - orders.length} left)`}
              </button>
            </div>
          )}
        </>
      )}
    </AccountPanel>
  );
}
