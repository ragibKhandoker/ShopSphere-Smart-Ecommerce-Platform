import { AlertCircle, ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, Loader2, RefreshCw } from 'lucide-react';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import { ordersApi } from '../../api/ordersApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import AdminOrderParts, { PartSteps, RequestFlag } from '../../components/orders/AdminOrderParts.tsx';
import CancelItemsDialog, { type CancelInput } from '../../components/orders/CancelItemsDialog.tsx';
import DeliveryFailedDialog from '../../components/orders/DeliveryFailedDialog.tsx';
import OrderStatusBadge from '../../components/orders/OrderStatusBadge.tsx';
import PartlyCancelled from '../../components/orders/PartlyCancelled.tsx';
import PaymentPill from '../../components/orders/PaymentPill.tsx';
import ShipOrderDialog from '../../components/orders/ShipOrderDialog.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { DeliveryFailureReason } from '@shopsphere/shared';
import type { Fulfillment, Order, OrderStatus, Shipment } from '../../types/order.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { adminLines } from '../../utils/cancellation.ts';
import { formatPrice } from '../../utils/format.js';
import { FULFILLMENT_LABELS, NEXT_STATUSES, STATUS_LABELS, formatDateTime, itemCount, nextForPart, type AdminStep } from '../../utils/orderStatus.ts';

const PAGE_SIZE = 20;
const FILTERS: (OrderStatus | 'all')[] = ['all', 'placed', 'shipped', 'delivered', 'cancelled'];

/** The order a dialog is about; with `part`, only that seller's part of it. */
interface Target {
  order: Order;
  part?: Fulfillment;
}

const customerOf = (o: Order) => (typeof o.user === 'object' && o.user ? o.user : null);

// ?order=<id>: only that order, with the same buttons. Admin notifications ("New order received") open it.
// /admin/orders: every order in the store, newest first, with buttons to move each one to
// its next status (Placed → Shipped → Delivered), and to cancel it or some of its items. Customers see the
// change on their tracking page straight away. Sellers move their own parts along in the Seller Center; here
// an admin can step in for one part, and confirms the cash of orders that sellers delivered.
export default function AdminOrdersPage() {
  const { notify } = useShop();
  const [params] = useSearchParams();
  const focus = /^[0-9a-f]{24}$/i.test(params.get('order') ?? '') ? (params.get('order') as string) : '';
  const [filter, setFilter] = useState<OrderStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ orders: Order[]; pages: number; total: number; counts: Partial<Record<OrderStatus, number>> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [toCancel, setToCancel] = useState<(Target & { id: number }) | null>(null);
  const [cancelErrors, setCancelErrors] = useState<Record<string, string | undefined>>({});
  const [toShip, setToShip] = useState<Target | null>(null);
  const [toFail, setToFail] = useState<Target | null>(null);
  const [toConfirm, setToConfirm] = useState<Order | null>(null);
  const [shipErrors, setShipErrors] = useState<Record<string, string | undefined>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (focus) {
        const { order } = await ordersApi.get(focus);
        setData((d) => ({ orders: [order], pages: 1, total: 1, counts: d?.counts ?? {} }));
      } else {
        setData(await ordersApi.all({ status: filter === 'all' ? undefined : filter, page, limit: PAGE_SIZE }));
      }
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, page, focus]);

  useEffect(() => {
    document.title = 'Manage orders | ShopSphere';
    load();
  }, [load]);

  // Refresh so counts and the current filter stay right.
  const saved = (order: Order) => {
    setData((d) => d && { ...d, orders: d.orders.map((o) => (o.id === order.id ? order : o)) });
    load();
  };

  const setStatus = async (
    { order, part }: Target,
    status: AdminStep,
    { shipment, note, failureReason }: { shipment?: Shipment; note?: string; failureReason?: DeliveryFailureReason } = {},
  ) => {
    setBusyId(order.id);
    setShipErrors({});
    try {
      const res = await ordersApi.setStatus(order.id, { status, shipment, note, failureReason, fulfillmentId: part?.id });
      const what = part ? `${part.shopName || 'ShopSphere'}’s part of #${order.orderNumber}` : `#${order.orderNumber}`;
      notify(status === 'delivery_failed' ? `${what}: the failed delivery is recorded.` : `${what} is now ${STATUS_LABELS[status].toLowerCase()}.`, { title: 'Order updated' });
      saved(res.order);
      setToShip(null);
    } catch (err) {
      const { message, fields } = readApiError(err);
      // A mistake in the shipping details: keep the dialog open and show it at the field.
      if (status === 'shipped' && Object.keys(fields).some((k) => k !== 'status')) {
        setShipErrors(fields);
        return;
      }
      setToShip(null);
      notify(message, { title: 'Could not update the order', variant: 'error' });
      load();
    } finally {
      setBusyId('');
      setToFail(null);
    }
  };

  const startCancel = (target: Target) => {
    setCancelErrors({});
    setToCancel({ ...target, id: Date.now() });
  };

  const cancel = async (order: Order, input: CancelInput<'admin'>) => {
    setBusyId(order.id);
    setCancelErrors({});
    try {
      const res = await cancellationApi.cancel(order.id, input);
      notify(`#${order.orderNumber}: ${res.message}. The stock is updated, and the customer and the sellers get an email.`, { title: 'Cancelled' });
      saved(res.order);
      setToCancel(null);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).some((f) => f !== 'status')) return setCancelErrors(fields);
      setToCancel(null);
      notify(message, { title: 'Could not cancel', variant: 'error' });
      load();
    } finally {
      setBusyId('');
    }
  };

  const confirmPayment = async (order: Order) => {
    setBusyId(order.id);
    try {
      const res = await ordersApi.confirmPayment(order.id);
      notify(`#${order.orderNumber} is paid.`, { title: 'Payment confirmed' });
      saved(res.order);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Could not confirm the payment', variant: 'error' });
      load();
    } finally {
      setBusyId('');
      setToConfirm(null);
    }
  };

  const step = (target: Target) => (status: AdminStep) => {
    if (status === 'delivery_failed') return setToFail(target);
    if (status !== 'shipped') return setStatus(target, status);
    setShipErrors({});
    setToShip(target);
  };

  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);

  return (
    <AccountPanel
      title="Manage orders"
      description="Move orders along as they ship. Customers see each change on their tracking page and get an email."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
        </button>
      }
    >
      {focus ? (
        <div className="admin-focus">
          <span>
            {data?.orders[0] && data.orders[0].id === focus ? (
              <>
                Showing order <strong>#{data.orders[0].orderNumber}</strong> only.
              </>
            ) : (
              'Showing one order.'
            )}
          </span>
          <Link to="/admin/orders" className="acc-link">
            <ArrowLeft size={14} aria-hidden="true" /> All orders
          </Link>
        </div>
      ) : (
        <div className="admin-filters" role="tablist" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              className={filter === f ? 'is-active' : ''}
              onClick={() => {
                setFilter(f);
                setPage(1);
              }}
            >
              {f === 'all' ? 'All' : STATUS_LABELS[f]}
              <span>{f === 'all' ? all : (counts[f] ?? 0)}</span>
            </button>
          ))}
        </div>
      )}

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load orders"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-loading">
          <Loader2 size={18} className="spin" /> Loading orders…
        </div>
      ) : data.orders.length === 0 ? (
        <EmptyState icon={<ClipboardList size={26} />} title="No orders here">
          {filter === 'all' ? 'No one has placed an order yet.' : `There are no ${STATUS_LABELS[filter].toLowerCase()} orders.`}
        </EmptyState>
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="admin-table admin-orders">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Items</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => {
                  const customer = customerOf(o);
                  const busy = busyId === o.id;
                  const only = o.fulfillments.length === 1 ? o.fulfillments[0] : null;
                  const next = only ? nextForPart(only.status) : NEXT_STATUSES[o.status];
                  // A failed delivery is always about one package, and so is sending it again.
                  const onStep = (s: AdminStep) => step({ order: o, ...(only && (s === 'delivery_failed' || only.status === 'delivery_failed') && { part: only }) })(s);
                  const onCancel = adminLines(o).length ? () => startCancel({ order: o }) : undefined;
                  return (
                    <Fragment key={o.id}>
                      <tr>
                        <td data-label="Order">
                          <Link to={`/my-orders/${o.id}`} className="admin-table__order">
                            #{o.orderNumber}
                          </Link>
                          <small>{formatDateTime(o.createdAt)}</small>
                        </td>
                        <td data-label="Customer">
                          <span className="admin-table__name">{customer?.name ?? 'Deleted account'}</span>
                          <small>{customer?.email ?? '—'}</small>
                        </td>
                        <td data-label="Items">{itemCount(o)}</td>
                        <td data-label="Total">
                          <div>
                            <strong>{formatPrice(o.total)}</strong>
                            <br />
                            <PaymentPill status={o.paymentStatus} cancelled={o.status === 'cancelled'} />
                          </div>
                        </td>
                        <td data-label="Status">
                          <div>
                            <OrderStatusBadge status={o.status} />{' '}
                            {o.partiallyCancelled && <PartlyCancelled />}{' '}
                            {only && <RequestFlag part={only} />}
                            {/* Where the seller is with it, when that says more. */}
                            {only && o.status !== 'cancelled' && !['pending', o.status].includes(only.status) && (
                              <small className="admin-table__step">{FULFILLMENT_LABELS[only.status]}</small>
                            )}
                          </div>
                        </td>
                        <td className="admin-table__actions">
                          {o.status === 'delivered' && o.paymentStatus === 'pending' ? (
                            <>
                              <button type="button" className="btn btn--primary btn--sm" onClick={() => setToConfirm(o)} disabled={Boolean(busyId)}>
                                Confirm payment
                              </button>
                              <PartSteps steps={[]} disabled={Boolean(busyId)} onStep={step({ order: o })} onCancel={onCancel} />
                            </>
                          ) : next.length === 0 && !onCancel ? (
                            <small className="admin-table__final">No further steps</small>
                          ) : (
                            <PartSteps steps={next} busy={busy} disabled={Boolean(busyId)} onStep={onStep} onCancel={onCancel} />
                          )}
                        </td>
                      </tr>
                      {o.fulfillments.length > 1 && (
                        <AdminOrderParts
                          order={o}
                          disabled={Boolean(busyId)}
                          onStep={(part, status) => step({ order: o, part })(status)}
                          onCancel={(part) => startCancel({ order: o, part })}
                        />
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data.pages > 1 && (
            <div className="admin-pager">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading}>
                <ChevronLeft size={15} /> Previous
              </button>
              <span>
                Page {page} of {data.pages}
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= data.pages || loading}
              >
                Next <ChevronRight size={15} />
              </button>
            </div>
          )}
        </>
      )}

      <ShipOrderDialog
        key={toShip ? `${toShip.order.id}-${toShip.part?.id}` : 'closed'}
        order={toShip?.order ?? null}
        shopName={toShip?.part && (toShip.part.shopName || 'ShopSphere')}
        errors={shipErrors}
        busy={Boolean(busyId)}
        onConfirm={(shipment) => toShip && setStatus(toShip, 'shipped', { shipment })}
        onCancel={() => setToShip(null)}
      />

      <DeliveryFailedDialog
        key={`fail-${toFail ? `${toFail.order.id}-${toFail.part?.id}` : 'closed'}`}
        open={Boolean(toFail)}
        orderNumber={toFail?.order.orderNumber ?? ''}
        shopName={toFail && toFail.order.fulfillments.length > 1 ? toFail.part?.shopName || 'ShopSphere' : undefined}
        busy={Boolean(busyId)}
        onConfirm={(note, failureReason) => toFail && setStatus(toFail, 'delivery_failed', { note, failureReason })}
        onCancel={() => setToFail(null)}
      />

      <CancelItemsDialog
        key={`cancel-${toCancel?.id ?? 0}`}
        role="admin"
        open={Boolean(toCancel)}
        orderNumber={toCancel?.order.orderNumber ?? ''}
        lines={toCancel ? adminLines(toCancel.order, toCancel.part?.id) : []}
        paid={toCancel?.order.paymentStatus === 'paid'}
        errors={cancelErrors}
        busy={Boolean(busyId)}
        onConfirm={(input) => toCancel && cancel(toCancel.order, input)}
        onCancel={() => setToCancel(null)}
      />

      <ConfirmDialog
        open={Boolean(toConfirm)}
        tone="primary"
        title="Did the cash arrive?"
        message={
          toConfirm
            ? `Order #${toConfirm.orderNumber} was delivered by its seller. Confirm only when ${formatPrice(toConfirm.total)} has been received: it then counts as revenue, and the customer gets an email.`
            : ''
        }
        confirmLabel="Confirm payment"
        busy={Boolean(busyId)}
        onConfirm={() => toConfirm && confirmPayment(toConfirm)}
        onCancel={() => setToConfirm(null)}
      />
    </AccountPanel>
  );
}
