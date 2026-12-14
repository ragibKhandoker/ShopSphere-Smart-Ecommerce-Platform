import { AlertCircle, ClipboardX } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ordersApi } from '../../api/ordersApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pager from '../../components/common/Pager.tsx';
import { CancellationEntry } from '../../components/orders/CancellationHistory.tsx';
import OrderStatusBadge from '../../components/orders/OrderStatusBadge.tsx';
import type { OrderCancellation } from '../../types/cancellation.ts';
import { readApiError } from '../../utils/accountValidation.ts';

const PAGE_SIZE = 10;

// /my-cancellations: everything that was cancelled in the customer's orders, by anyone, newest first.
export default function MyCancellationsPage() {
  const [data, setData] = useState<{ cancellations: OrderCancellation[]; total: number; pages: number } | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await ordersApi.myCancellations(page, PAGE_SIZE));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [page]);
  useEffect(() => {
    document.title = 'My cancellations | ShopSphere';
    load();
  }, [load]);

  return (
    <AccountPanel title="My cancellations" description="Orders and items that were cancelled, why, and what happened to your money.">
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your cancellations"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading cancellations">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.cancellations.length === 0 ? (
        <EmptyState
          icon={<ClipboardX size={26} />}
          title="Nothing was cancelled"
          action={
            <Link to="/my-orders" className="btn btn--primary">
              View my orders
            </Link>
          }
        >
          To cancel an order, open it in My orders. That works until the seller starts preparing it.
        </EmptyState>
      ) : (
        <>
          <ul className={`cancel-history ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.cancellations.map((c) => (
              <CancellationEntry
                key={c.id}
                c={c}
                viewer="customer"
                intro={
                  <div className="cancel-entry__order">
                    <Link to={`/my-orders/${c.order.id}`} className="admin-table__order">
                      #{c.order.orderNumber}
                    </Link>
                    <OrderStatusBadge status={c.order.status} />
                    <span>{c.type === 'order' ? 'The whole order was cancelled' : 'Some of the items were cancelled'}</span>
                  </div>
                }
              />
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </AccountPanel>
  );
}
