import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw, Search, TicketPercent, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { couponApi } from '../../api/couponApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import WelcomeCouponSettingsForm from '../../components/admin/WelcomeCouponSettingsForm.tsx';
import type { AdminCouponPage, CouponFilter } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { COUPON_STATE_LABELS, couponAmount } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';

const FILTERS: { value: CouponFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'used', label: 'Used' },
  { value: 'expired', label: 'Expired' },
];

// /admin/coupons: the rules for welcome coupons, and every coupon given out so far.
export default function AdminCouponsPage() {
  const [filter, setFilter] = useState<CouponFilter>('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<AdminCouponPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await couponApi.all({ status: filter, search: query, page }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, query, page]);

  useEffect(() => {
    document.title = 'Coupons | ShopSphere admin';
    load();
  }, [load]);

  const find = (text: string) => {
    setPage(1);
    setQuery(text.trim());
  };

  return (
    <div className="acc-stack">
      <WelcomeCouponSettingsForm />

      <AccountPanel
        title="Coupons given out"
        description="A coupon counts as used once an order is placed with it. Cancelling that order frees it again."
        action={
          <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
          </button>
        }
      >
        <div className="seller-toolbar">
          <div className="admin-filters" role="tablist" aria-label="Filter coupons">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={filter === f.value}
                className={filter === f.value ? 'is-active' : ''}
                onClick={() => {
                  setFilter(f.value);
                  setPage(1);
                }}
              >
                {f.label}
                <span>{data?.counts[f.value] ?? 0}</span>
              </button>
            ))}
          </div>
          <form
            className="seller-search"
            role="search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              find(search);
            }}
          >
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Code, email or user ID"
              aria-label="Search coupons"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={80}
            />
            {query && (
              <button
                type="button"
                className="seller-search__clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  find('');
                }}
              >
                <X size={15} />
              </button>
            )}
          </form>
        </div>

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load coupons"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="acc-skeleton-lines" aria-busy="true">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : data.coupons.length === 0 ? (
          <EmptyState icon={<TicketPercent size={26} />} title={query ? 'No matching coupons' : 'No coupons here'}>
            {query ? 'Try another code or email.' : 'Coupons appear here when new members sign up.'}
          </EmptyState>
        ) : (
          <>
            <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
              <table className="admin-table cpn-table">
                <thead>
                  <tr>
                    <th>Coupon</th>
                    <th>Customer</th>
                    <th>Discount</th>
                    <th>Valid until</th>
                    <th>Status</th>
                    <th>Order</th>
                  </tr>
                </thead>
                <tbody>
                  {data.coupons.map((c) => (
                    <tr key={c.id}>
                      <td data-label="Coupon">
                        <div>
                          <code>{c.code}</code>
                          <small>Created {formatDate(c.createdAt)}</small>
                        </div>
                      </td>
                      <td data-label="Customer">
                        <div className="cpn-table__customer">
                          <span className="admin-table__name">{c.customer?.name ?? 'Deleted account'}</span>
                          <small title={c.customer && `User ID: ${c.customer.id}` || undefined}>{c.customer?.email ?? '—'}</small>
                        </div>
                      </td>
                      <td data-label="Discount">
                        <div>
                          <strong>{couponAmount(c)}</strong>
                          <small>
                            {c.maxDiscount !== null && `max ${formatPrice(c.maxDiscount)}, `}min {formatPrice(c.minPurchase)}
                          </small>
                        </div>
                      </td>
                      <td data-label="Valid until">{formatDate(c.expiresAt)}</td>
                      <td data-label="Status">
                        <span className={`cpn-state cpn-state--${c.state}`}>{COUPON_STATE_LABELS[c.state]}</span>
                      </td>
                      <td data-label="Order">
                        {c.order ? (
                          <div>
                            <Link to={`/my-orders/${c.order.id}`} className="admin-table__order">
                              #{c.order.orderNumber}
                            </Link>
                            <small>
                              {formatPrice(c.redeemedDiscount ?? 0)} off{c.redeemedAt && `, ${formatDate(c.redeemedAt)}`}
                            </small>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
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
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p + 1)} disabled={page >= data.pages || loading}>
                  Next <ChevronRight size={15} />
                </button>
              </div>
            )}
          </>
        )}
      </AccountPanel>
    </div>
  );
}
