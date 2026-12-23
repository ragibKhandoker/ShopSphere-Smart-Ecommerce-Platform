import { AlertCircle, ArrowLeft, CheckCircle2, MapPin, PackageSearch, RefreshCw, Wallet, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ordersApi } from '../../api/ordersApi.ts';
import { ApiError } from '../../api/client.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import CancelOutcome from '../../components/orders/CancelOutcome.tsx';
import CancellationHistory from '../../components/orders/CancellationHistory.tsx';
import CodVerificationPanel from '../../components/orders/CodVerificationPanel.tsx';
import CustomerCancel from '../../components/orders/CustomerCancel.tsx';
import CustomerReturn from '../../components/orders/CustomerReturn.tsx';
import FulfillmentBadge from '../../components/orders/FulfillmentBadge.tsx';
import FulfillmentTimeline from '../../components/orders/FulfillmentTimeline.tsx';
import ItemReview from '../../components/orders/ItemReview.tsx';
import OrderNote from '../../components/orders/OrderNote.tsx';
import OrderPackages from '../../components/orders/OrderPackages.tsx';
import OrderStatusBadge from '../../components/orders/OrderStatusBadge.tsx';
import OrderTimeline from '../../components/orders/OrderTimeline.tsx';
import PartlyCancelled from '../../components/orders/PartlyCancelled.tsx';
import ReturnHistory from '../../components/orders/ReturnHistory.tsx';
import ShipmentInfo from '../../components/orders/ShipmentInfo.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useNotifications } from '../../context/NotificationContext.tsx';
import useMyReviews from '../../hooks/useMyReviews.ts';
import type { Order, OrderItem } from '../../types/order.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { orderCouponTerms } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import {
  FULFILLMENT_MESSAGES,
  PAYMENT_LABELS,
  PAYMENT_STATUS_LABELS,
  formatDateTime,
  isOnTheWay,
  itemCount,
  onlySellerPart,
  statusMessage,
  unitsOf,
} from '../../utils/orderStatus.ts';

/** While an order is still moving, check for a new status this often. */
const REFRESH_MS = 30_000;

// /my-orders/:id: one order with its tracking timeline, items, address and payment.
// Data comes from GET /api/v1/orders/:id, which only returns the signed-in customer's own orders.
export default function OrderDetailsPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const justPlaced = Boolean((location.state as { justPlaced?: boolean } | null)?.justPlaced);
  // ?cancel=1: from "Cancel order" in the list.
  const [params, setParams] = useSearchParams();
  const [startCancel] = useState(() => params.has('cancel'));
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(
    async (quiet = false) => {
      if (quiet) setRefreshing(true);
      try {
        const res = await ordersApi.get(id);
        setOrder(res.order);
        setError('');
        setNotFound(false);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(readApiError(err).message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id],
  );

  useEffect(() => {
    setLoading(true);
    setOrder(null);
    load();
  }, [load]);

  useEffect(() => {
    if (order) document.title = `Order #${order.orderNumber} | ShopSphere`;
  }, [order]);

  // Reloading the page shouldn't open the dialog again.
  useEffect(() => {
    if (params.has('cancel')) setParams({}, { replace: true });
  }, [params, setParams]);

  // Keep the timeline current while the order is still on its way (only when the tab is visible).
  const final = order?.status === 'delivered' || order?.status === 'cancelled';
  useEffect(() => {
    if (!order || final) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, REFRESH_MS);
    const onVisible = () => document.visibilityState === 'visible' && load(true);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [order, final, load]);

  // A notification just arrived live (shipped, delivered, a cancellation answered...): show the new status at once.
  const { arrivals } = useNotifications();
  const seenArrivals = useRef(arrivals);
  useEffect(() => {
    if (arrivals === seenArrivals.current) return;
    seenArrivals.current = arrivals;
    load(true);
  }, [arrivals, load]);

  // From "Rate your purchase" in a notification: straight to the items, where the reviews are.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!order || scrolled.current || location.hash !== '#items') return;
    scrolled.current = true;
    requestAnimationFrame(() => document.getElementById('items')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [order, location.hash]);

  // Products of sellers' stores can be reviewed once they were delivered and paid for.
  const { user } = useAuth();
  const canReview = (item: OrderItem) =>
    order?.status === 'delivered' &&
    order.paymentStatus === 'paid' &&
    Boolean(item.seller) &&
    item.quantity > item.cancelledQuantity &&
    item.seller !== user?.id &&
    order.fulfillments.some((f) => f.seller === item.seller && f.status === 'delivered');
  const { reviews, change: changeReview } = useMyReviews(order?.items.filter(canReview).map((i) => i.product) ?? []);

  const back = (
    <Link to="/my-orders" className="order-back">
      <ArrowLeft size={16} /> All orders
    </Link>
  );

  if (loading) {
    return (
      <div className="acc-stack">
        {back}
        <div className="acc-panel order-skeleton" aria-busy="true" aria-label="Loading order">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="acc-stack">
        {back}
        <AccountPanel title="Order details">
          {notFound ? (
            <EmptyState
              icon={<PackageSearch size={26} />}
              title="Order not found"
              action={
                <Link to="/my-orders" className="btn btn--primary">
                  View my orders
                </Link>
              }
            >
              We couldn’t find this order in your account. Check the link, or open it from your order list.
            </EmptyState>
          ) : (
            <EmptyState
              icon={<AlertCircle size={26} />}
              title="Couldn’t load this order"
              action={
                <button type="button" className="btn btn--ghost" onClick={() => load()}>
                  Try again
                </button>
              }
            >
              {error}
            </EmptyState>
          )}
        </AccountPanel>
      </div>
    );
  }

  // Admins open the orders of customers here too; they cancel on their own page.
  const isMine = (typeof order.user === 'object' ? order.user?.id : order.user) === user?.id;
  const count = itemCount(order);
  const a = order.shippingAddress;
  const parts = order.fulfillments;
  // Sent by one seller: every step they take is shown. With several, each package shows its own.
  const onlyPart = onlySellerPart(order);
  const shipment = onlyPart?.shipment ?? (parts.some((f) => f.shipment) && parts.length > 1 ? undefined : order.shipment);

  return (
    <div className="acc-stack">
      {back}

      {justPlaced && order.status === 'placed' && (
        <div className="order-success" role="status">
          <CheckCircle2 size={22} aria-hidden="true" />
          <div>
            <strong>Thank you! Your order has been placed.</strong>
            <span>
              Order #{order.orderNumber}. You’ll pay {formatPrice(order.total)} in cash when it’s delivered.
              {order.codVerification?.state === 'phone' && ' One more step: please verify your phone number below.'}
              {order.codVerification?.state === 'confirmation' && ' Please confirm your order below.'}
            </span>
          </div>
        </div>
      )}

      {isMine && order.codVerification && order.codVerification.state !== 'none' && (
        <CodVerificationPanel orderId={order.id} state={`${order.codVerification.state}-${order.status}`} onChanged={() => load(true)} />
      )}

      <section className="acc-panel order-track">
        <header className="order-track__head">
          <div>
            <h1>Order #{order.orderNumber}</h1>
            <p>
              Placed on {formatDateTime(order.createdAt)} · {count} {count === 1 ? 'item' : 'items'}
            </p>
          </div>
          <div className="order-track__status">
            {onlyPart ? <FulfillmentBadge status={onlyPart.status} /> : <OrderStatusBadge status={order.status} />}
            {order.partiallyCancelled && <PartlyCancelled />}
            {!final && (
              <button
                type="button"
                className="order-refresh"
                onClick={() => load(true)}
                disabled={refreshing}
                title="Check for updates"
              >
                <RefreshCw size={14} className={refreshing ? 'spin' : ''} /> {refreshing ? 'Updating…' : 'Refresh'}
              </button>
            )}
          </div>
        </header>
        <div className="order-track__body">
          <p className={`order-track__msg order-track__msg--${order.status}`}>{onlyPart ? FULFILLMENT_MESSAGES[onlyPart.status] : statusMessage(order)}</p>
          {onlyPart ? <FulfillmentTimeline status={onlyPart.status} history={onlyPart.statusHistory} /> : <OrderTimeline order={order} />}
          <CancelOutcome order={order} isMine={isMine} />
          {onlyPart?.cancelReason && !order.cancellations.length && (
            <p className="order-package__reason">
              <strong>Why it was cancelled:</strong> {onlyPart.cancelReason}
            </p>
          )}
          {shipment && <ShipmentInfo shipment={shipment} showEstimate={onlyPart ? isOnTheWay(onlyPart.status) : !final} />}
          {isMine && <CustomerCancel key={order.id} order={order} startOpen={startCancel} onSaved={setOrder} onStale={() => load(true)} />}
          {isMine && <CustomerReturn key={`return-${order.id}`} order={order} onSaved={setOrder} onStale={() => load(true)} />}
          {error && (
            <p className="form-alert" role="alert">
              <AlertCircle size={18} /> Couldn’t check for updates: {error}
            </p>
          )}
        </div>
      </section>

      {parts.length > 1 && <OrderPackages order={order} />}
      <CancellationHistory cancellations={order.cancellations} viewer={isMine ? 'customer' : 'admin'} />
      <ReturnHistory returns={order.returns ?? []} viewer={isMine ? 'customer' : 'admin'} />

      <div className="order-detail-grid">
        <AccountPanel id="items" title={`Items (${count})`}>
          <ul className="order-items">
            {order.items.map((item) => (
              <li key={item.product} className={`order-item ${item.cancelledQuantity === item.quantity ? 'is-cancelled' : ''}`}>
                <Link to={`/product/${item.product}`} className="order-item__img">
                  <img {...fixedImg(item.image, 80)} alt="" loading="lazy" decoding="async" />
                </Link>
                <div className="order-item__info">
                  <small>{item.brand}</small>
                  <Link to={`/product/${item.product}`}>{item.title}</Link>
                  <span>
                    {formatPrice(item.price)} × {unitsOf(item)}
                  </span>
                  {item.campaign && (
                    <small className="order-item__campaign">
                      <Zap size={12} aria-hidden="true" /> {item.campaign.name} · sale price (regular {formatPrice(item.campaign.regularPrice)})
                    </small>
                  )}
                  {item.cancelledQuantity > 0 && (
                    <em className="cancelled-note">{item.cancelledQuantity === item.quantity ? 'Cancelled' : `${item.cancelledQuantity} of ${item.quantity} cancelled`}</em>
                  )}
                  {item.returnedQuantity > 0 && (
                    <em className="cancelled-note returned-note">{item.returnedQuantity === item.quantity - item.cancelledQuantity ? 'Returned' : `${item.returnedQuantity} returned`}</em>
                  )}
                  {reviews && canReview(item) && <ItemReview item={item} review={reviews.get(item.product)} onChange={changeReview} />}
                </div>
                <strong className="order-item__total">{formatPrice(item.price * unitsOf(item))}</strong>
              </li>
            ))}
          </ul>
        </AccountPanel>

        <div className="acc-stack">
          <AccountPanel title="Order summary">
            <dl className="order-sum">
              <div>
                <dt>Items ordered</dt>
                <dd>{formatPrice(order.itemsTotal)}</dd>
              </div>
              {order.discount > 0 && (
                <div>
                  <dt>
                    Discount{order.couponCode && ` (${order.couponCode})`}
                    {order.coupon && <small>{orderCouponTerms(order.coupon)}</small>}
                  </dt>
                  <dd className="is-discount">−{formatPrice(order.discount)}</dd>
                </div>
              )}
              <div>
                <dt>Delivery{order.shippingDiscount > 0 && order.couponCode && ` (${order.couponCode})`}</dt>
                <dd className={order.shippingFee ? '' : 'is-free'}>
                  {order.shippingDiscount > 0 && <del>{formatPrice(order.shippingDiscount)}</del>} {order.shippingFee ? formatPrice(order.shippingFee) : 'Free'}
                </dd>
              </div>
              {order.cancelledAmount > 0 && (
                <div>
                  <dt>Cancelled items</dt>
                  <dd>−{formatPrice(order.cancelledAmount)}</dd>
                </div>
              )}
              <div className="order-sum__total">
                <dt>Total</dt>
                <dd>{formatPrice(order.total)}</dd>
              </div>
              {order.refundAmount > 0 && (
                <div>
                  <dt>
                    {order.returns?.some((r) => r.refund)
                      ? order.cancellations.some((c) => c.refund)
                        ? 'Refund for cancelled and returned items'
                        : 'Refund for returned items'
                      : 'Refund for cancelled items'}
                  </dt>
                  <dd>−{formatPrice(order.refundAmount)}</dd>
                </div>
              )}
            </dl>
            <div className="order-pay">
              <span className="order-pay__icon" aria-hidden="true">
                <Wallet size={18} />
              </span>
              <div>
                <strong>{PAYMENT_LABELS[order.paymentMethod]}</strong>
                <small className={`is-${order.paymentStatus}`}>
                  {order.status === 'cancelled' && order.paymentStatus === 'pending'
                    ? 'Nothing to pay'
                    : PAYMENT_STATUS_LABELS[order.paymentStatus]}
                </small>
              </div>
            </div>
          </AccountPanel>

          <AccountPanel title={isMine ? 'Note to Seller' : 'Customer Note'}>
            <OrderNote note={order.sellerNote} />
          </AccountPanel>

          <AccountPanel title="Delivery address">
            <div className="order-address">
              <MapPin size={18} aria-hidden="true" />
              <div>
                <strong>{a.fullName}</strong>
                <address>
                  {a.street}
                  <br />
                  {a.city}, {a.state} {a.postalCode}
                  <br />
                  {a.country}
                </address>
                <small>{a.phone}</small>
              </div>
            </div>
          </AccountPanel>
        </div>
      </div>
    </div>
  );
}
