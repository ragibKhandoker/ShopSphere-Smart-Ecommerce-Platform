import { Repeat, TrendingUp, UserPlus, Users, UsersRound } from 'lucide-react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, CustomerGrowth } from '../../../../types/analytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { formatDayRange, formatPercent } from '../../../../utils/sellerAnalytics.ts';
import ChartCard, { Figure } from '../../../admin/ChartCard.tsx';
import StatisticsCard from '../../../admin/StatisticsCard.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { SectionOr, useSection } from '../Section.tsx';
import { CustomerTable, CustomerTotalChart, NewReturningChart } from './CustomerCharts.tsx';
import ExportButton from './ExportButton.tsx';

// Section 4: how the shop's own customer base grows. New and returning are counted for this shop only: buying from
// another shop first makes nobody a returning customer here.
export default function CustomerGrowthSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const section = useSection<CustomerGrowth>(() => sellerAnalyticsApi.customerGrowth(query).then((r) => r.analytics), queryKey);
  const g = section.data;
  const s = g?.summary;
  const vs = g ? `vs ${formatDayRange(g.period.previousFirstDay, g.period.previousLastDay)}` : undefined;

  return (
    <div id="customers" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <Users size={18} aria-hidden="true" /> Customer growth
        </h3>
        <ExportButton query={query} section="customers" label="customer growth" />
      </div>
      <div className={`dash-stats aa-stats ${section.loading && g ? 'is-busy' : ''}`} aria-busy={section.loading}>
        <StatisticsCard
          loading={!s}
          title="Customers this period"
          icon={Users}
          tone="primary"
          value={s && formatCount(s.activeCustomers)}
          change={s?.growthRate}
          changeLabel={vs}
          hint={
            s && (
              <span>
                {formatCount(s.totalCustomers)} customers in all so far
                <MetricHelp label="Customer growth rate">
                  Customers with a paid order from your shop in this period, against the period before. With no customers before, there is nothing to compare.
                </MetricHelp>
              </span>
            )
          }
        />
        <StatisticsCard
          loading={!s}
          title="New customers"
          icon={UserPlus}
          tone="success"
          value={s && formatCount(s.newCustomers)}
          hint={
            s && (
              <span>
                First order from your shop in this period
                <MetricHelp label="New customers">A customer whose first paid order from your shop is in this period, even if they bought from other shops before.</MetricHelp>
              </span>
            )
          }
        />
        <StatisticsCard
          loading={!s}
          title="Returning customers"
          icon={Repeat}
          tone="info"
          value={s && formatCount(s.returningCustomers)}
          hint={
            s && (
              <span>
                Bought from you before, and again now
                <MetricHelp label="Returning customers">A customer with a paid order from your shop before this period, who ordered from you again in it.</MetricHelp>
              </span>
            )
          }
        />
        <StatisticsCard
          loading={!s}
          title="Repeat purchase rate"
          icon={TrendingUp}
          tone="accent"
          value={s && (s.repeatPurchaseRate === null ? '—' : formatPercent(s.repeatPurchaseRate))}
          hint={
            s && (
              <span>
                {formatCount(s.multiOrderCustomers)} customer{s.multiOrderCustomers === 1 ? '' : 's'} with 2+ orders
                <MetricHelp label="Repeat purchase rate">
                  Of the customers who bought from you in this period, the share who placed more than one paid order in it.
                </MetricHelp>
              </span>
            )
          }
        />
      </div>

      <SectionOr section={section} title="Customer growth" height={240}>
        {(c) =>
          !c.summary.totalCustomers ? (
            <div className="dash-card">
              <div className="sa-empty">
                <UsersRound size={22} aria-hidden="true" />
                <strong>No customers yet</strong>
                <span>Customers are counted once their order from your shop is paid.</span>
              </div>
            </div>
          ) : (
            <>
              <div className="dash-duo">
                <ChartCard title="Customer base" subtitle="Everyone who has bought from your shop, up to each day of the period." busy={section.loading} table={<CustomerTable points={c.points} unit={c.unit} />}>
                  <CustomerTotalChart points={c.points} unit={c.unit} />
                </ChartCard>
                <ChartCard
                  title="New vs returning"
                  subtitle="Customers buying in each part of the period, first-timers and returning ones."
                  busy={section.loading}
                  figures={
                    <ul className="aa-keys" aria-label="Legend">
                      <li>
                        <i className="aa-key aa-key--new" aria-hidden="true" /> New
                      </li>
                      <li>
                        <i className="aa-key aa-key--returning" aria-hidden="true" /> Returning
                      </li>
                    </ul>
                  }
                  table={<CustomerTable points={c.points} unit={c.unit} />}
                >
                  <NewReturningChart points={c.points} unit={c.unit} />
                </ChartCard>
              </div>
              <div className="dash-duo">
                <section className="dash-card" aria-labelledby="aa-cust-avg">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="aa-cust-avg">Per customer</h3>
                      <p>For the customers who bought in this period.</p>
                    </div>
                  </header>
                  <div className="dash-card__figures">
                    <Figure label="Orders per customer" value={c.summary.averageOrdersPerCustomer.toLocaleString('en-IN', { maximumFractionDigits: 2 })} />
                    <Figure label="Sales per customer" value={formatPrice(c.summary.averageRevenuePerCustomer)} />
                    <Figure label="Previous period" value={formatCount(c.summary.previousCustomers)} note="customers" />
                  </div>
                </section>
                <section className="dash-card" aria-labelledby="aa-cust-top">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="aa-cust-top">Most valuable repeat customers</h3>
                      <p>By sales this period. Shown by a label that is only for your shop: no names or contact details.</p>
                    </div>
                  </header>
                  {c.topRepeatCustomers.length ? (
                    <ol className="aa-top">
                      {c.topRepeatCustomers.map((t) => (
                        <li key={t.label}>
                          <span>{t.label}</span>
                          <small>{formatCount(t.orders)} orders</small>
                          <strong>{formatPrice(t.revenue)}</strong>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="sa-muted">No customer ordered more than once in this period.</p>
                  )}
                </section>
              </div>
            </>
          )
        }
      </SectionOr>
    </div>
  );
}
