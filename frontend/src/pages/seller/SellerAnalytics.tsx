import { AlertCircle, BadgePercent, Banknote, Info, Receipt, RefreshCw, ShoppingBag } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { sellerAnalyticsApi } from '../../api/sellerAnalyticsApi.ts';
import { EmptyState } from '../../components/account/AccountPanel.tsx';
import ChartCard, { Figure } from '../../components/admin/ChartCard.tsx';
import SalesChart, { SalesTable } from '../../components/admin/SalesChart.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import AnalyticsRecentOrders from '../../components/seller/analytics/AnalyticsRecentOrders.tsx';
import { BreakdownChart, BreakdownTable } from '../../components/seller/analytics/FinancialBreakdown.tsx';
import MetricHelp from '../../components/seller/analytics/MetricHelp.tsx';
import OrdersDonut, { OrdersTable } from '../../components/seller/analytics/OrdersDonut.tsx';
import Sparkline from '../../components/seller/analytics/Sparkline.tsx';
import TopProductsTable from '../../components/seller/analytics/TopProductsTable.tsx';
import type {
  AnalyticsOverview,
  AnalyticsPeriod,
  AnalyticsQuery,
  FinancialBreakdown,
  OrderDistribution,
  RecentOrders,
  SalesTrend,
  TopProductSort,
  TopProducts,
} from '../../types/analytics.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatCount } from '../../utils/dashboard.ts';
import { formatPrice } from '../../utils/format.js';
import { ANALYTICS_RANGES, TOP_PRODUCT_SORTS, formatDayRange, formatPercent, queryFromParams } from '../../utils/sellerAnalytics.ts';

const UNIT_WORD = { day: 'day', week: 'week', month: 'month' } as const;

interface Section<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

/** One part of the page: loads on its own, so one failing call never blanks the others. */
function useSection<T>(load: () => Promise<T>, key: string): Section<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const run = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const res = await load();
      if (ticket === latest.current) setData(res);
    } catch (err) {
      if (ticket === latest.current) setError(readApiError(err).message);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    run();
  }, [run]);
  return { data, error, loading, reload: run };
}

// /seller/analytics: the shop's sales, orders, average order value, platform fees and earnings for a period,
// compared with the period before. Every number is worked out on the server from the shop's own orders.
export default function SellerAnalytics() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params), [params]);
  const sort = (TOP_PRODUCT_SORTS.find((s) => s.value === params.get('sort'))?.value ?? 'revenue') as TopProductSort;
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;

  const overview = useSection<AnalyticsOverview>(() => sellerAnalyticsApi.overview(query).then((r) => r.analytics), key);
  const sales = useSection<SalesTrend>(() => sellerAnalyticsApi.sales(query).then((r) => r.analytics), key);
  const orders = useSection<OrderDistribution>(() => sellerAnalyticsApi.orders(query).then((r) => r.analytics), key);
  const financials = useSection<FinancialBreakdown>(() => sellerAnalyticsApi.financials(query).then((r) => r.analytics), key);
  const top = useSection<TopProducts>(() => sellerAnalyticsApi.topProducts(query, sort).then((r) => r.analytics), `${key}|${sort}`);
  const recent = useSection<RecentOrders>(() => sellerAnalyticsApi.recentOrders(query).then((r) => r.analytics), key);
  const all = [overview, sales, orders, financials, top, recent];
  const anyLoading = all.some((s) => s.loading);

  useEffect(() => {
    document.title = 'Store analytics | Seller Center | ShopSphere';
  }, []);

  const setQuery = (next: AnalyticsQuery) => {
    const p = new URLSearchParams(params);
    p.set('range', next.range ?? '30d');
    p.delete('from');
    p.delete('to');
    if (next.range === 'custom' && next.from && next.to) {
      p.set('from', next.from);
      p.set('to', next.to);
    }
    setParams(p, { replace: true });
  };
  const setSort = (next: TopProductSort) => {
    const p = new URLSearchParams(params);
    p.set('sort', next);
    setParams(p, { replace: true });
  };

  const o = overview.data;
  const period: AnalyticsPeriod | undefined = o?.period ?? sales.data?.period;
  const vs = period ? `vs ${formatDayRange(period.previousFirstDay, period.previousLastDay)}` : 'vs previous period';
  const prevShort = period ? formatDayRange(period.previousFirstDay, period.previousLastDay) : 'Previous period';
  const rangeName = ANALYTICS_RANGES.find((r) => r.value === query.range)?.label ?? '';
  const m = o?.money.current;
  const mp = o?.money.previous;
  const first = !o;

  return (
    <div className="dash seller-analytics">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Seller Center</p>
          <h2>Store analytics</h2>
          <p>
            Sales, orders and earnings of your shop for <strong>{query.range === 'custom' && period ? formatDayRange(period.firstDay, period.lastDay) : rangeName.toLowerCase()}</strong>
            {period && query.range !== 'custom' && <> ({formatDayRange(period.firstDay, period.lastDay)})</>}, worked out from your real orders. Bangladesh time.
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => all.forEach((s) => s.reload())} disabled={anyLoading}>
          <RefreshCw size={15} className={anyLoading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </header>

      <AnalyticsDateFilter value={query} onChange={setQuery} />

      {overview.error && !o ? (
        <div className="dash-card">
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load your analytics"
            action={
              <button type="button" className="btn btn--primary" onClick={overview.reload}>
                <RefreshCw size={15} aria-hidden="true" /> Try again
              </button>
            }
          >
            {overview.error}
          </EmptyState>
        </div>
      ) : (
        <>
          {overview.error && (
            <div className="form-alert dash-alert" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {overview.error} Showing the last numbers that loaded.
            </div>
          )}

          <div className={`dash-stats ${overview.loading && !first ? 'is-busy' : ''}`} aria-busy={overview.loading}>
            <StatisticsCard
              loading={first}
              title="Total sales"
              icon={Banknote}
              tone="primary"
              value={m && formatPrice(m.sellerRevenue)}
              change={o?.changes.sales}
              changeLabel={vs}
              hint={
                m && (
                  <span className="sa-card-hint">
                    <span>
                      {formatPrice(m.grossSales)} gross, less discounts and refunds
                      <MetricHelp label="Total sales">
                        What customers paid for your items in paid orders and kept: gross sales less your share of coupons and refunds. Shipping is not included. Counted on the day the order was paid.
                      </MetricHelp>
                    </span>
                    {sales.data && <Sparkline values={sales.data.points.map((p) => p.revenue)} />}
                  </span>
                )
              }
            />
            <StatisticsCard
              loading={first}
              title="Total orders"
              icon={ShoppingBag}
              tone="accent"
              value={o && formatCount(o.orders.current.total)}
              change={o?.changes.orders}
              changeLabel={vs}
              hint={
                o && (
                  <span>
                    {formatCount(o.orders.current.completed)} delivered · {formatCount(o.orders.current.pending)} open · {formatCount(o.orders.current.cancelled)} cancelled
                    <MetricHelp label="Total orders">
                      Orders placed in this period that include your products, by the status of your part. Open means not delivered or cancelled yet.
                    </MetricHelp>
                  </span>
                )
              }
            />
            <StatisticsCard
              loading={first}
              title="Average order value"
              icon={Receipt}
              tone="info"
              value={m && formatPrice(m.averageOrderValue)}
              change={o?.changes.averageOrderValue}
              changeLabel={vs}
              hint={
                m &&
                mp && (
                  <span>
                    Previous {formatPrice(mp.averageOrderValue)} · {formatCount(m.eligibleOrders)} paid order{m.eligibleOrders === 1 ? '' : 's'}
                    <MetricHelp label="Average order value">
                      Total sales divided by the paid orders that still have something in them. Cancelled orders and fully refunded orders are left out.
                    </MetricHelp>
                  </span>
                )
              }
            />
            <StatisticsCard
              loading={first}
              title="Platform fees"
              icon={BadgePercent}
              tone="warning"
              value={m && formatPrice(m.platformFees)}
              change={o?.changes.platformFees}
              changeLabel={vs}
              hint={
                o &&
                m && (
                  <span>
                    {m.effectiveFeeRate !== null ? `${formatPercent(m.effectiveFeeRate)} of sales` : 'No sales yet'} · new orders {formatPercent(o.commission.currentRate)}
                    <MetricHelp label="Platform fees">
                      The ShopSphere commission. Each order keeps the rate that applied to your shop when it was placed, taken from your sales after discounts and refunds.
                    </MetricHelp>
                  </span>
                )
              }
            />
          </div>

          {o && <CommissionNote overview={o} />}

          <section className="dash-card sa-net" aria-labelledby="sa-net-title" aria-busy={overview.loading}>
            <header className="dash-card__head">
              <div>
                <h3 id="sa-net-title">Net earnings</h3>
                <p>What you earn from this period’s paid orders, after refunds and the platform fee.</p>
              </div>
            </header>
            {m ? (
              <div className="sa-net__strip">
                <NetStep label="Gross sales" value={m.grossSales} />
                <NetStep label="Discounts" value={m.discounts} minus />
                <NetStep label="Refunds" value={m.refunds} minus note={m.refundedOrders ? `${m.refundedOrders} order${m.refundedOrders === 1 ? '' : 's'}` : undefined} />
                <NetStep label="Platform commission" value={m.platformFees} minus />
                <NetStep label="Other deductions" value={m.otherDeductions} minus note="none on ShopSphere" />
                <div className="sa-net__total">
                  <span>Net earnings</span>
                  <strong>{formatPrice(m.netEarnings)}</strong>
                  {o && <ChangeText change={o.changes.netEarnings} vs={vs} />}
                </div>
              </div>
            ) : (
              <span className="skeleton" style={{ width: '100%', height: 72, borderRadius: 12 }} />
            )}
          </section>

          <SectionOr section={sales} title="Sales over time" height={300}>
            {(s) => (
              <ChartCard
                title="Sales over time"
                subtitle={`Your sales per ${UNIT_WORD[s.unit]}, after discounts and refunds. Hover or use the arrow keys to read each ${UNIT_WORD[s.unit]}.`}
                busy={sales.loading}
                figures={
                  <>
                    <Figure label="Sales" value={formatPrice(s.total)} />
                    <Figure label="Paid orders" value={formatCount(s.orders)} />
                  </>
                }
                table={<SalesTable points={s.points} unit={s.unit} />}
                footer="Cash on Delivery orders count on the day they are paid. Unpaid and cancelled orders are not counted."
              >
                <SalesChart points={s.points} unit={s.unit} />
              </ChartCard>
            )}
          </SectionOr>

          <div className="dash-duo">
            <SectionOr section={orders} title="Orders by status" height={240}>
              {(d) => (
                <ChartCard
                  title="Orders by status"
                  subtitle="Orders placed in this period, by where your part is now."
                  busy={orders.loading}
                  figures={
                    <>
                      <Figure label="Orders" value={formatCount(d.total)} />
                      <Figure label="With a refund" value={formatCount(d.refunded)} />
                    </>
                  }
                  table={<OrdersTable data={d} />}
                >
                  <OrdersDonut data={d} />
                </ChartCard>
              )}
            </SectionOr>

            <SectionOr section={financials} title="Financial breakdown" height={240}>
              {(f) => (
                <ChartCard
                  title="Financial breakdown"
                  subtitle="From gross sales to net earnings."
                  busy={financials.loading}
                  table={<BreakdownTable current={f.current} previous={f.previous} previousLabel={prevShort} />}
                >
                  <BreakdownChart money={f.current} />
                </ChartCard>
              )}
            </SectionOr>
          </div>

          <SectionOr section={financials} title="Compared with the previous period" height={200} quiet>
            {(f) => (
              <section className="dash-card" aria-labelledby="sa-compare-title">
                <header className="dash-card__head">
                  <div>
                    <h3 id="sa-compare-title">Compared with the previous period</h3>
                    <p>Each line of your earnings, this period and {prevShort}.</p>
                  </div>
                </header>
                <div className="dash-table-wrap sa-table-wrap">
                  <BreakdownTable current={f.current} previous={f.previous} previousLabel={prevShort} />
                </div>
              </section>
            )}
          </SectionOr>

          <section className={`dash-card ${top.loading && top.data ? 'is-busy' : ''}`} aria-labelledby="sa-top-title" aria-busy={top.loading}>
            <header className="dash-card__head">
              <div>
                <h3 id="sa-top-title">Top products</h3>
                <p>Your products that sold best in this period. Units and sales count only what customers paid for and kept.</p>
              </div>
              <div className="dash-view-toggle sa-sort" role="radiogroup" aria-label="Sort top products by">
                {TOP_PRODUCT_SORTS.map((s) => (
                  <button key={s.value} type="button" role="radio" aria-checked={sort === s.value} onClick={() => setSort(s.value)}>
                    {s.label}
                  </button>
                ))}
              </div>
            </header>
            <div className="dash-card__body">
              <SectionBody section={top}>{(t) => <TopProductsTable products={t.products} />}</SectionBody>
            </div>
          </section>

          <section className="dash-card" aria-labelledby="sa-recent-title" aria-busy={recent.loading}>
            <header className="dash-card__head">
              <div>
                <h3 id="sa-recent-title">Recent orders</h3>
                <p>Latest orders of this period with your products. Amounts are your part only.</p>
              </div>
              <Link to="/seller/orders" className="acc-link">
                All shop orders
              </Link>
            </header>
            <div className="dash-card__body">
              <SectionBody section={recent}>{(r) => <AnalyticsRecentOrders orders={r.orders} />}</SectionBody>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function CommissionNote({ overview: o }: { overview: AnalyticsOverview }) {
  const notes: string[] = [];
  if (o.commission.currentRate === 0) notes.push('No platform commission is set for your shop right now, so new orders carry no fee.');
  else notes.push(`New orders of your shop carry a ${formatPercent(o.commission.currentRate)} platform fee (${o.commission.source === 'seller' ? 'a rate agreed for your shop' : 'the ShopSphere rate'}). Orders already placed keep the rate they were placed with.`);
  if (o.commission.ordersWithoutRate > 0)
    notes.push(`${o.commission.ordersWithoutRate} paid order${o.commission.ordersWithoutRate === 1 ? ' was' : 's were'} placed before commissions were recorded, so no fee is counted on ${o.commission.ordersWithoutRate === 1 ? 'it' : 'them'}.`);
  return (
    <p className="sa-note">
      <Info size={16} aria-hidden="true" />
      <span>{notes.join(' ')}</span>
    </p>
  );
}

function NetStep({ label, value, minus, note }: { label: string; value: number; minus?: boolean; note?: string }) {
  return (
    <div className={`sa-net__step ${minus ? 'is-minus' : ''}`}>
      <span>{label}</span>
      <strong>
        {minus && value ? '− ' : ''}
        {formatPrice(value)}
      </strong>
      {note && <small>{note}</small>}
    </div>
  );
}

function ChangeText({ change, vs }: { change: number | null; vs: string }) {
  if (change === null) return <small>Nothing to compare {vs.replace(/^vs /, 'with ')}</small>;
  if (change === 0) return <small>No change {vs}</small>;
  return (
    <small className={change > 0 ? 'is-up' : 'is-down'}>
      {change > 0 ? 'Up' : 'Down'} {formatPercent(Math.abs(change))} {vs}
    </small>
  );
}

function Retry({ title, section }: { title: string; section: Section<unknown> }) {
  return (
    <EmptyState
      icon={<AlertCircle size={24} />}
      title={`Couldn’t load ${title.toLowerCase()}`}
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={section.reload}>
          <RefreshCw size={15} aria-hidden="true" /> Try again
        </button>
      }
    >
      {section.error}
    </EmptyState>
  );
}

/** A whole card: a skeleton the first time, a retry when it fails, else the card. */
function SectionOr<T>({ section, title, height, quiet, children }: { section: Section<T>; title: string; height: number; quiet?: boolean; children: (data: T) => ReactNode }) {
  if (section.data) return <>{children(section.data)}</>;
  if (section.error) {
    if (quiet) return null;
    return (
      <div className="dash-card">
        <Retry title={title} section={section as Section<unknown>} />
      </div>
    );
  }
  return (
    <div className="dash-card dash-card--loading" aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
      <span className="skeleton" style={{ width: 180, height: 18, borderRadius: 6 }} />
      <span className="skeleton" style={{ width: '100%', height, borderRadius: 12 }} />
    </div>
  );
}

/** The inside of a card: skeleton rows, a retry, or the content. */
function SectionBody<T>({ section, children }: { section: Section<T>; children: (data: T) => ReactNode }) {
  if (section.error && !section.data) return <Retry title="this list" section={section as Section<unknown>} />;
  if (!section.data)
    return (
      <div className="acc-skeleton-lines" aria-hidden="true">
        <span className="skeleton" />
        <span className="skeleton" />
        <span className="skeleton" />
      </div>
    );
  return <>{children(section.data)}</>;
}
