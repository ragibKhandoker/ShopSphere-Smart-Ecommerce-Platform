import { AlertCircle, ArrowLeft, Banknote, Loader2, Pencil, ReceiptText, ShoppingBag, TicketPercent, Trash2, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { promoCodeApi } from '../../api/promoCodeApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import usePromoCodeActions from '../../hooks/usePromoCodeActions.tsx';
import CopyCodeButton from '../../components/coupon/CopyCodeButton.tsx';
import Pager from '../../components/common/Pager.tsx';
import OrderStatusBadge from '../../components/orders/OrderStatusBadge.tsx';
import type { PromoCode, PromoCodeAnalytics } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { PROMO_STATE_LABELS, promoAmount, promoPeriod, promoUses } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';

const rulesOf = (p: PromoCode): [string, ReactNode][] => [
  ['Discount', promoAmount(p)],
  ...(p.type === 'percentage' ? [['Maximum discount', p.maxDiscount === null ? 'No limit' : formatPrice(p.maxDiscount)] as [string, string]] : []),
  ['Minimum purchase', p.minPurchase ? formatPrice(p.minPurchase) : 'None'],
  ['Valid', promoPeriod(p)],
  ['Total uses', promoUses(p)],
  ['Per customer', p.perCustomerLimit === null ? 'No limit' : `${p.perCustomerLimit} ${p.perCustomerLimit === 1 ? 'order' : 'orders'}`],
  ['Who', p.newCustomersOnly ? 'First order only' : 'Every customer'],
  ['Products', [...p.categories.map((c) => c.name), ...p.products.map((x) => x.title), ...p.sellers.map((s) => `everything from ${s.shopName}`)].join(', ') || (p.everything ? 'All products' : 'None: what it was for has been deleted')],
];

// /admin/coupons/:id: how a promo code is doing: its rules, totals, and the orders placed with it.
export default function AdminPromoCodePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PromoCodeAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const next = await promoCodeApi.analytics(id, page);
      setData(next);
      document.title = `${next.promoCode.code} | ShopSphere admin`;
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [id, page]);
  useEffect(() => {
    load();
  }, [load]);

  const { busy, toggle, askDelete, dialogs } = usePromoCodeActions(load, () => navigate('/admin/coupons', { replace: true }));
  const back = (
    <Link to="/admin/coupons" className="order-back">
      <ArrowLeft size={16} aria-hidden="true" /> All promo codes
    </Link>
  );

  if (error || !data) {
    return (
      <div className="acc-stack">
        {back}
        {error ? (
          <AccountPanel title="Promo code">
            <EmptyState
              icon={<AlertCircle size={26} />}
              title="Couldn’t load this promo code"
              action={
                <button type="button" className="btn btn--ghost" onClick={load}>
                  Try again
                </button>
              }
            >
              {error}
            </EmptyState>
          </AccountPanel>
        ) : (
          <div className="acc-panel order-skeleton" aria-busy="true" aria-label="Loading promo code">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        )}
      </div>
    );
  }

  const { promoCode: p, stats, usages } = data;
  return (
    <div className="acc-stack">
      {back}

      <section className="acc-panel">
        <div className="acc-panel__body promo-head">
          <div className="promo-head__code">
            <h1>{p.code}</h1>
            <span className={`cpn-state cpn-state--${p.state}`}>{PROMO_STATE_LABELS[p.state]}</span>
            <CopyCodeButton code={p.code} className="btn btn--ghost btn--sm" />
          </div>
          {p.description && <p>{p.description}</p>}
          <dl className="promo-rules">
            {rulesOf(p).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="promo-head__actions">
            <Link to={`/admin/coupons/${p.id}/edit`} className="btn btn--primary btn--sm">
              <Pencil size={14} aria-hidden="true" /> Edit
            </Link>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => toggle(p)} disabled={Boolean(busy)}>
              {busy && <Loader2 size={14} className="spin" aria-hidden="true" />} Switch {p.enabled ? 'off' : 'on'}
            </button>
            {p.usedCount === 0 && (
              <button type="button" className="btn btn--ghost btn--sm admin-table__cancel" onClick={() => askDelete(p)} disabled={Boolean(busy)}>
                <Trash2 size={14} aria-hidden="true" /> Delete
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="dash-stats" aria-label="Totals">
        <StatisticsCard title="Orders" value={stats.orders.toLocaleString('en-IN')} icon={ShoppingBag} hint="Placed with this code" />
        <StatisticsCard title="Customers" value={stats.customers.toLocaleString('en-IN')} icon={Users} hint="Who used it" />
        <StatisticsCard title="Discount given" value={formatPrice(stats.totalDiscount)} icon={TicketPercent} tone="accent" hint="Saved by customers" />
        <StatisticsCard title="Order value" value={formatPrice(stats.orderValue)} icon={Banknote} tone="success" hint="After the discount" />
      </section>

      <AccountPanel title="Orders with this code" description="Newest first. Cancelling a whole order gives its use back, so it isn’t listed any more.">
        {usages.length === 0 ? (
          <EmptyState icon={<ReceiptText size={26} />} title="Not used yet">
            Orders placed with {p.code} appear here.
          </EmptyState>
        ) : (
          <>
            <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
              <table className="admin-table cpn-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Saved</th>
                    <th>Order total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {usages.map((u) => (
                    <tr key={u.id}>
                      <td data-label="Order">
                        <div>
                          {u.order ? (
                            <Link to={`/my-orders/${u.order.id}`} className="admin-table__order">
                              #{u.order.orderNumber}
                            </Link>
                          ) : (
                            'Deleted order'
                          )}
                          <small>{formatDateTime(u.usedAt)}</small>
                        </div>
                      </td>
                      <td data-label="Customer">
                        <div className="cpn-table__customer">
                          <span className="admin-table__name">{u.customer?.name ?? 'Deleted account'}</span>
                          <small>{u.customer?.email ?? '—'}</small>
                        </div>
                      </td>
                      <td data-label="Saved">
                        <strong>{formatPrice(u.discount)}</strong>
                      </td>
                      <td data-label="Order total">{u.order ? formatPrice(u.order.total) : '—'}</td>
                      <td data-label="Status">{u.order ? <OrderStatusBadge status={u.order.status} /> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
          </>
        )}
      </AccountPanel>
      {dialogs}
    </div>
  );
}
