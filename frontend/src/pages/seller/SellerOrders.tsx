import { AlertCircle, ChevronLeft, ChevronRight, ClipboardList, MapPin, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import OrderStatusBadge from '../../components/orders/OrderStatusBadge.tsx';
import type { OrderStatus } from '../../types/order.ts';
import type { SellerOrder } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime, PAYMENT_STATUS_LABELS, STATUS_LABELS } from '../../utils/orderStatus.ts';

const FILTERS: (OrderStatus | 'all')[] = ['all', 'placed', 'shipped', 'delivered', 'cancelled'];

// /seller/orders: orders that include this seller's products. Only their own lines are
// shown, and no customer contact details. ShopSphere handles delivery and payment.
export default function SellerOrders() {
  const [filter, setFilter] = useState<OrderStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ orders: SellerOrder[]; pages: number; total: number; counts: Partial<Record<OrderStatus, number>> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await sellerApi.orders({ status: filter, page, limit: 10 }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, page]);

  useEffect(() => {
    document.title = 'Orders | Seller Center';
    load();
  }, [load]);

  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);

  return (
    <AccountPanel
      title="Orders"
      description="Orders that include your products. ShopSphere delivers them and collects the payment."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      }
    >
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
        <div className="acc-skeleton-lines" aria-hidden="true">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.orders.length === 0 ? (
        <EmptyState icon={<ClipboardList size={26} />} title={filter === 'all' ? 'No orders yet' : `No ${STATUS_LABELS[filter].toLowerCase()} orders`}>
          {filter === 'all' ? 'When shoppers buy your products, their orders show up here.' : 'Try another status.'}
        </EmptyState>
      ) : (
        <>
          <ul className={`seller-orders ${loading ? 'is-loading' : ''}`}>
            {data.orders.map((o) => (
              <li key={o.id} className="seller-order">
                <header className="seller-order__head">
                  <div>
                    <strong>#{o.orderNumber}</strong>
                    <small>
                      {formatDateTime(o.createdAt)} · {o.customerName}
                      {o.city && (
                        <>
                          {' '}
                          · <MapPin size={12} aria-hidden="true" /> {o.city}
                        </>
                      )}
                    </small>
                  </div>
                  <div className="seller-order__status">
                    <span className={`pay-pill pay-pill--${o.paymentStatus}`}>
                      {o.paymentStatus === 'pending' ? 'Unpaid' : PAYMENT_STATUS_LABELS[o.paymentStatus]}
                    </span>
                    <OrderStatusBadge status={o.status} />
                  </div>
                </header>
                <ul className="seller-order__items">
                  {o.items.map((i) => (
                    <li key={i.productId}>
                      <img src={i.image} alt="" width={44} height={44} loading="lazy" />
                      <span className="seller-order__title">{i.title}</span>
                      <span className="seller-order__qty">
                        {formatPrice(i.price)} × {i.quantity}
                      </span>
                      <strong>{formatPrice(i.price * i.quantity)}</strong>
                    </li>
                  ))}
                </ul>
                <footer className="seller-order__foot">
                  <span>Your items</span>
                  <strong>{formatPrice(o.subtotal)}</strong>
                </footer>
              </li>
            ))}
          </ul>

          {data.pages > 1 && (
            <div className="admin-pager">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading}>
                <ChevronLeft size={15} /> Previous
              </button>
              <span>
                Page {page} of {data.pages}
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p + 1)} disabled={page >= data.pages || loading}>
                Next <ChevronRight size={15} />
              </button>
            </div>
          )}
        </>
      )}
    </AccountPanel>
  );
}
