import { AlertCircle, ArrowRight, Banknote, PackageCheck, RefreshCw, ShoppingBag, Store, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi } from '../../api/adminApi.ts';
import { EmptyState } from '../../components/account/AccountPanel.tsx';
import ChartCard, { Figure } from '../../components/admin/ChartCard.tsx';
import CustomerGrowthChart, { CustomerGrowthTable } from '../../components/admin/CustomerGrowthChart.tsx';
import DashboardDateFilter from '../../components/admin/DashboardDateFilter.tsx';
import OrderNotificationsCard from '../../components/admin/OrderNotificationsCard.tsx';
import OrderStatusChart, { OrderStatusTable } from '../../components/admin/OrderStatusChart.tsx';
import RecentOrdersTable from '../../components/admin/RecentOrdersTable.tsx';
import SalesChart, { SalesTable } from '../../components/admin/SalesChart.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import type { DashboardRange, DashboardStats } from '../../types/dashboard.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatCount, previousLabel, rangeLabel } from '../../utils/dashboard.ts';
import { formatPrice } from '../../utils/format.js';

const UNIT_WORD = { day: 'day', week: 'week', month: 'month' } as const;

const plus = (n: number) => (n > 0 ? `+${formatCount(n)}` : '0');

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

// /admin/dashboard: store performance at a glance. Every figure comes from the server
// (GET /api/v1/admin/dashboard/stats) and follows the date range picked at the top.
export default function AdminDashboardPage() {
  const [range, setRange] = useState<DashboardRange>('30d');
  const [data, setData] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async (r: DashboardRange) => {
    const id = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminApi.dashboardStats(r);
      if (id === latest.current) setData(res); // ignore answers to older range clicks
    } catch (err) {
      if (id === latest.current) setError(readApiError(err).message);
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'Dashboard | ShopSphere';
  }, []);

  useEffect(() => {
    load(range);
  }, [load, range]);

  // Shown while the first load runs; later reloads keep the old numbers on screen, dimmed.
  const first = !data;
  const busy = loading && !first;
  const vs = `vs ${previousLabel(range)}`;
  const period = rangeLabel(range).toLowerCase();
  const s = data?.summary;
  const avgOrder = data && data.sales.paidOrders ? data.sales.total / data.sales.paidOrders : 0;

  return (
    <div className="dash">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Store admin</p>
          <h2>Dashboard</h2>
          <p>
            Sales, orders and customers for <strong>{period}</strong>, worked out from real orders.
            {data && <span className="dash-head__updated"> Updated {timeOf(data.generatedAt)}.</span>}
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => load(range)} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </header>

      <DashboardDateFilter value={range} onChange={setRange} />

      {error && !data ? (
        <div className="dash-card">
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load the dashboard"
            action={
              <button type="button" className="btn btn--primary" onClick={() => load(range)}>
                <RefreshCw size={15} aria-hidden="true" /> Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        </div>
      ) : (
        <>
          {error && (
            <div className="form-alert dash-alert" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error} Showing the last numbers that loaded.
            </div>
          )}

          {data && data.pendingSellers > 0 && (
            <Link to="/admin/sellers" className="dash-notice">
              <span className="dash-notice__icon" aria-hidden="true">
                <Store size={18} />
              </span>
              <span>
                <strong>
                  {data.pendingSellers} seller application{data.pendingSellers === 1 ? '' : 's'} waiting for review
                </strong>
                <small>New shops can’t list products until you approve them.</small>
              </span>
              <span className="dash-notice__cta">
                Review <ArrowRight size={14} aria-hidden="true" />
              </span>
            </Link>
          )}

          <div className={`dash-stats ${busy ? 'is-busy' : ''}`} aria-busy={loading}>
            <StatisticsCard
              loading={first}
              title="Total sales"
              icon={Banknote}
              tone="primary"
              value={s && formatPrice(s.totalSales.value)}
              change={s?.totalSales.change}
              changeLabel={vs}
              hint={data && `From ${formatCount(data.sales.paidOrders)} paid order${data.sales.paidOrders === 1 ? '' : 's'}`}
            />
            <StatisticsCard
              loading={first}
              title="Total orders"
              icon={ShoppingBag}
              tone="accent"
              value={s && formatCount(s.totalOrders.value)}
              change={s?.totalOrders.change}
              changeLabel={vs}
              hint={s && `${formatCount(s.totalOrders.pending)} pending right now`}
            />
            <StatisticsCard
              loading={first}
              title="Total customers"
              icon={Users}
              tone="info"
              value={s && formatCount(s.totalCustomers.value)}
              change={s?.totalCustomers.change}
              changeLabel={`sign-ups ${vs}`}
              hint={s && (s.totalCustomers.newInRange ? `${plus(s.totalCustomers.newInRange)} new in ${period}` : `No new sign-ups in ${period}`)}
            />
            <StatisticsCard
              loading={first}
              title="Delivered orders"
              icon={PackageCheck}
              tone="success"
              value={s && formatCount(s.deliveredOrders.value)}
              change={s?.deliveredOrders.change}
              changeLabel={vs}
              hint={`Delivered in ${period}`}
            />
          </div>

          <OrderNotificationsCard />

          {first ? (
            <div className="dash-card dash-card--loading" aria-busy="true">
              <span className="skeleton" style={{ width: 180, height: 18, borderRadius: 6 }} />
              <span className="skeleton" style={{ width: '100%', height: 260, borderRadius: 12 }} />
            </div>
          ) : (
            data && (
              <>
                <ChartCard
                  title="Sales over time"
                  subtitle={`Paid revenue per ${UNIT_WORD[data.sales.unit]}, ${period}. Unpaid and cancelled orders are not counted.`}
                  busy={busy}
                  figures={
                    <>
                      <Figure label="Revenue" value={formatPrice(data.sales.total)} />
                      <Figure label="Paid orders" value={formatCount(data.sales.paidOrders)} />
                      <Figure label="Average order" value={formatPrice(Math.round(avgOrder))} />
                    </>
                  }
                  table={<SalesTable points={data.sales.points} unit={data.sales.unit} />}
                  footer="Cash on Delivery orders count as paid on the day they are delivered. Dates in Bangladesh time."
                >
                  <SalesChart points={data.sales.points} unit={data.sales.unit} />
                </ChartCard>

                <div className="dash-duo">
                  <ChartCard
                    title="Orders by status"
                    subtitle={`Orders placed in ${period}, by where they are now.`}
                    busy={busy}
                    figures={
                      <>
                        <Figure label="Orders" value={formatCount(data.orders.total)} />
                        <Figure label="Pending now" value={formatCount(s!.totalOrders.pending)} note="placed or shipped" />
                      </>
                    }
                    table={<OrderStatusTable byStatus={data.orders.byStatus} />}
                    footer={
                      <Link to="/admin/orders" className="acc-link">
                        Manage orders <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    }
                  >
                    <OrderStatusChart byStatus={data.orders.byStatus} />
                  </ChartCard>

                  <ChartCard
                    title="New customers"
                    subtitle={`Sign-ups per ${UNIT_WORD[data.sales.unit]}, ${period}. Admin accounts are not counted.`}
                    busy={busy}
                    figures={
                      <>
                        <Figure label="All customers" value={formatCount(data.customers.total)} />
                        <Figure label="New this month" value={plus(data.customers.newThisMonth)} />
                        <Figure label="New this year" value={plus(data.customers.newThisYear)} />
                      </>
                    }
                    table={<CustomerGrowthTable points={data.customers.points} unit={data.sales.unit} />}
                  >
                    <CustomerGrowthChart points={data.customers.points} unit={data.sales.unit} />
                  </ChartCard>
                </div>

                <ChartCard
                  title="Recent orders"
                  subtitle={`The latest ${data.recentOrders.length || ''} orders in the store, newest first.`.replace('  ', ' ')}
                  busy={busy}
                  className="dash-card--table"
                  footer={
                    <Link to="/admin/orders" className="btn btn--ghost btn--sm">
                      View all orders <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  }
                >
                  <RecentOrdersTable orders={data.recentOrders} />
                </ChartCard>
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
