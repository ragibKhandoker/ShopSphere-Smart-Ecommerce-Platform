import { AlertCircle, ClipboardList, RefreshCw, SearchX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import SellerOrderFilters from '../../components/seller/orders/SellerOrderFilters.tsx';
import SellerOrderStats from '../../components/seller/orders/SellerOrderStats.tsx';
import SellerOrderTable from '../../components/seller/orders/SellerOrderTable.tsx';
import useSellerOrderActions from '../../hooks/useSellerOrderActions.tsx';
import type { SellerOrderFilters as Filters, SellerOrderPage, SellerOrderStats as Stats } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { hasFilters, readFilters, writeFilters } from '../../utils/sellerOrders.ts';

const PAGE_SIZE = 10;

// /seller/orders: orders with this seller's products, with statistics, filters and the next step of each.
// Only their own lines are shown. The filters are in the URL, so "back" from an order returns to them.
export default function SellerOrders() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);
  const [data, setData] = useState<SellerOrderPage | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async () => {
    // Filters changed quickly: only the last answer counts.
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const page = await sellerApi.orders({ ...filters, limit: PAGE_SIZE });
      if (mine !== request.current) return;
      // Past the last page, e.g. after the only order on it moved to another status.
      if (page.orders.length === 0 && page.total > 0 && filters.page > page.pages) {
        setParams(writeFilters({ ...filters, page: page.pages }), { replace: true, preventScrollReset: true });
      } else {
        setData(page);
      }
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
    // setParams changes with every navigation, and only needs the newest filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);
  // The numbers are extra: without them the list still works.
  const loadStats = useCallback(() => sellerApi.orderStats().then((res) => setStats(res.stats), () => {}), []);

  useEffect(() => {
    document.title = 'Order management | Seller Center';
    loadStats();
  }, [loadStats]);
  useEffect(() => {
    load();
  }, [load]);

  const refresh = () => {
    load();
    loadStats();
  };
  const { startUpdate, startCancel, dialogs } = useSellerOrderActions(refresh, refresh);

  const change = (changes: Partial<Filters>) => setParams(writeFilters({ ...filters, page: 1, ...changes }), { preventScrollReset: true });
  const clear = () => setParams(filters.sort === 'newest' ? '' : `?sort=${filters.sort}`, { preventScrollReset: true });
  const hrefFor = (changes: Partial<Filters>) => `/seller/orders${writeFilters({ ...filters, page: 1, ...changes })}`;
  const filtered = hasFilters(filters);

  return (
    <div className="seller-page">
      <header className="so-head">
        <div>
          <p className="dash-head__eyebrow">Seller Center</p>
          <h2>Order Management</h2>
          <p>Manage your customer orders and track fulfillment progress.</p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </header>

      <SellerOrderStats stats={stats} active={filters.status} hrefFor={(status) => hrefFor({ status })} />

      <AccountPanel
        title="Orders"
        description={data ? `${data.total} ${data.total === 1 ? 'order' : 'orders'}${filtered ? (data.total === 1 ? ' matches' : ' match') + ' your filters' : ''}` : 'Loading your orders…'}
      >
        <SellerOrderFilters filters={filters} counts={data?.counts ?? {}} active={filtered} onChange={change} onClear={clear} />

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load orders"
            action={
              <button type="button" className="btn btn--ghost" onClick={refresh}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="so-skeleton" aria-busy="true" aria-label="Loading orders">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="skeleton" />
            ))}
          </div>
        ) : data.orders.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={<SearchX size={26} />}
              title="No orders match"
              action={
                <button type="button" className="btn btn--ghost" onClick={clear}>
                  Clear filters
                </button>
              }
            >
              Try another search, status or date.
            </EmptyState>
          ) : (
            <EmptyState icon={<ClipboardList size={26} />} title="No orders yet">
              When shoppers buy your products, their orders show up here.
            </EmptyState>
          )
        ) : (
          <>
            <SellerOrderTable orders={data.orders} loading={loading} onUpdate={startUpdate} onCancel={startCancel} />
            <Pagination page={data.page} pages={data.pages} hrefFor={(page) => hrefFor({ page })} />
          </>
        )}
      </AccountPanel>

      {dialogs}
    </div>
  );
}
