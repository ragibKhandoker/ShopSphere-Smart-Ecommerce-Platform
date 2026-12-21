import { AlertTriangle, Ban, CalendarX, CircleX, Lightbulb, PackageX, ShieldCheck, Store, Wallet } from 'lucide-react';
import { useState } from 'react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, CancelInitiator, CancellationAnalytics } from '../../../../types/analytics.ts';
import { bucketLabel, formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { INITIATORS, rateText, unitsText } from '../../../../utils/performanceAnalytics.ts';
import { formatDayRange, formatPercent } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import ExportButton from '../advanced/ExportButton.tsx';
import { Delta, Kpi, KpiSkeletons, RankBars, TrendLines } from './PerformanceCharts.tsx';
import { ProductCell } from './BestSellersSection.tsx';
import { categoryChoices, Optional, productChoices } from './RankingControls.tsx';

// Section C: of the orders placed in the period, how many the shop's items were cancelled in, by whom and why.
// Only reasons that were really given are shown: nothing is made up for older orders.
export default function CancellationsSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [by, setBy] = useState('');
  const [product, setProduct] = useState('');
  const [category, setCategory] = useState('');
  const filters = { by: (by || undefined) as CancelInitiator | undefined, product: product || undefined, category: category || undefined };
  const section = useSection<CancellationAnalytics>(() => sellerAnalyticsApi.cancellations(query, filters).then((r) => r.analytics), `${queryKey}|${by}|${product}|${category}`);
  const c = section.data;
  const vs = c ? `vs ${formatDayRange(c.period.previousFirstDay, c.period.previousLastDay)}` : '';
  const filtered = Boolean(by || product || category);

  return (
    <div id="cancellations" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <CircleX size={18} aria-hidden="true" /> Cancellations
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <Optional label="Cancelled by" all="Anyone" value={by} options={INITIATORS} onChange={setBy} />
            <Optional label="Product" all="All products" value={product} options={productChoices(c?.options.products)} onChange={setProduct} />
            <Optional label="Category" all="All categories" value={category} options={categoryChoices(c?.options.categories)} onChange={setCategory} />
          </div>
          <ExportButton query={query} section="cancellations" extra={filters} label="cancellations" />
        </div>
      </div>

      {section.error && !c ? (
        <div className="dash-card">
          <Retry title="Cancellations" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && c ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!c ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title="Cancellation rate"
                  icon={Ban}
                  tone="danger"
                  value={rateText(c.current.rate)}
                  delta={<Delta value={c.rateChange} unit="pt" good="down" label={vs} />}
                  hint={
                    <span>
                      {formatCount(c.current.cancelledOrders)} of {formatCount(c.current.orders)} orders
                      <MetricHelp label="Cancellation rate">
                        Orders placed in this period with your products, in which none of your items went ahead, out of all of them. Lower is better.
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Partly cancelled"
                  icon={PackageX}
                  tone="warning"
                  value={formatCount(c.current.partlyCancelledOrders)}
                  hint={<span>orders where only some of your items were cancelled</span>}
                />
                <Kpi
                  title="Cancelled units"
                  icon={CircleX}
                  tone="accent"
                  value={formatCount(c.cancelledUnits)}
                  hint={
                    <span>
                      in {formatCount(c.cancellations)} cancellation{c.cancellations === 1 ? '' : 's'}
                      {by && ` by ${INITIATORS.find((i) => i.value === by)?.label.toLowerCase()}`}
                    </span>
                  }
                />
                <Kpi
                  title="Sales lost"
                  icon={Wallet}
                  tone="info"
                  value={formatPrice(c.impact.total)}
                  hint={
                    <span>
                      {formatPrice(c.impact.refunded)} refunded after payment
                      <MetricHelp label="Sales lost to cancellations">
                        The price of the cancelled items. Most are cancelled before anything was paid; the rest was paid and refunded by ShopSphere.
                      </MetricHelp>
                    </span>
                  }
                />
              </>
            )}
          </div>

          {c && !c.current.orders && !c.cancellations ? (
            <div className="dash-card">
              <div className="sa-empty">
                <ShieldCheck size={22} aria-hidden="true" />
                <strong>{filtered ? 'Nothing matches these filters' : 'No orders placed in this period'}</strong>
                <span>{filtered ? 'Try another product, category or initiator.' : 'Cancellation figures show once customers order from your shop.'}</span>
              </div>
            </div>
          ) : (
            c && (
              <>
                <div className="dash-duo">
                  <ChartCard
                    title="Cancellation rate over time"
                    subtitle="Share of the orders placed in each part of the period that were cancelled."
                    busy={section.loading}
                    table={
                      <table className="dash-table">
                        <thead>
                          <tr>
                            <th scope="col">{c.unit === 'month' ? 'Month' : c.unit === 'week' ? 'Week' : 'Day'}</th>
                            <th scope="col">Orders</th>
                            <th scope="col">Cancelled</th>
                            <th scope="col">Rate</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...c.trend].reverse().map((t) => (
                            <tr key={t.start}>
                              <th scope="row">{bucketLabel(t.start, t.end, c.unit)}</th>
                              <td>{formatCount(t.orders)}</td>
                              <td>{formatCount(t.cancelledOrders)}</td>
                              <td>{rateText(t.rate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }
                  >
                    <TrendLines
                      points={c.trend}
                      series={[{ key: 'rate', label: 'cancelled', colour: 'var(--cat-8)', values: c.trend.map((t) => t.rate ?? 0) }]}
                      unit={c.unit}
                      label="Cancellation rate"
                      tick={(n) => `${n}%`}
                      format={(n, _s, i) => `${formatPercent(n)} (${formatCount(c.trend[i].cancelledOrders)} of ${formatCount(c.trend[i].orders)})`}
                      min={10}
                    />
                  </ChartCard>
                  <section className="dash-card" aria-labelledby="pa-cx-why">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-cx-why">Why and by whom</h3>
                        <p>Each cancellation counts once. A request the shop agreed to counts as the customer’s.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <h4>By reason</h4>
                      <RankBars rows={c.byReason.map((b) => ({ key: b.key, label: b.label, value: b.count, note: formatPrice(b.value) }))} format={formatCount} label="Cancellations by reason" empty="No cancellations in this period." />
                    </div>
                    <div className="aa-panel">
                      <h4>Cancelled by</h4>
                      <RankBars rows={c.byInitiator.map((b) => ({ key: b.key, label: b.label, value: b.count, note: unitsText(b.units) }))} format={formatCount} label="Cancellations by initiator" empty="No cancellations in this period." />
                    </div>
                  </section>
                </div>

                <div className="dash-duo">
                  <section className="dash-card" aria-labelledby="pa-cx-products">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-cx-products">Most cancelled products</h3>
                        <p>Units cancelled out of the units ordered in this period.</p>
                      </div>
                    </header>
                    {c.products.length ? (
                      <div className="dash-table-wrap sa-table-wrap">
                        <table className="dash-table pa-table">
                          <thead>
                            <tr>
                              <th scope="col">Product</th>
                              <th scope="col">Ordered</th>
                              <th scope="col">Cancelled</th>
                              <th scope="col">Rate</th>
                              <th scope="col">Value</th>
                            </tr>
                          </thead>
                          <tbody>
                            {c.products.slice(0, 10).map((p) => (
                              <tr key={p.id}>
                                <th scope="row">
                                  <ProductCell p={{ productId: p.id, title: p.title, image: p.image, category: p.category }} />
                                </th>
                                <td>{formatCount(p.orderedUnits)}</td>
                                <td>{formatCount(p.cancelledUnits)}</td>
                                <td>{rateText(p.rate)}</td>
                                <td>{formatPrice(p.value)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="sa-muted">No products were cancelled in this period.</p>
                    )}
                  </section>
                  <section className="dash-card" aria-labelledby="pa-cx-more">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-cx-more">When it happened</h3>
                        <p>The package’s status when the items were cancelled, and their categories.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <h4>By order status</h4>
                      <RankBars rows={c.byStatus.map((b) => ({ key: b.key, label: b.label, value: b.count }))} format={formatCount} label="Cancellations by order status" empty="No cancellations in this period." />
                    </div>
                    <div className="aa-panel">
                      <h4>By category (units)</h4>
                      <RankBars rows={c.byCategory.map((b) => ({ key: b.key, label: b.label, value: b.units }))} format={formatCount} label="Cancelled units by category" empty="No cancellations in this period." />
                    </div>
                  </section>
                </div>

                <section className="dash-card" aria-labelledby="pa-cx-insights">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pa-cx-insights">
                        <Lightbulb size={18} aria-hidden="true" /> What stands out
                      </h3>
                    </div>
                  </header>
                  <div className="aa-insights pa-insights">
                    <div className="aa-insight">
                      <PackageX size={18} aria-hidden="true" />
                      <span>Most cancelled product</span>
                      <strong>{c.insights.mostCancelledProduct ?? '—'}</strong>
                    </div>
                    <div className="aa-insight">
                      <AlertTriangle size={18} aria-hidden="true" />
                      <span>Commonest reason</span>
                      <strong>{c.insights.commonestReason ?? '—'}</strong>
                    </div>
                    <div className="aa-insight">
                      <CalendarX size={18} aria-hidden="true" />
                      <span>Highest rate</span>
                      <strong>{c.insights.worstPeriod ? bucketLabel(c.insights.worstPeriod.start, c.insights.worstPeriod.end, c.unit) : '—'}</strong>
                      {c.insights.worstPeriod && <small>{formatPercent(c.insights.worstPeriod.rate)} cancelled</small>}
                    </div>
                    <div className="aa-insight">
                      <Store size={18} aria-hidden="true" />
                      <span>Cancelled by your shop</span>
                      <strong>{rateText(c.insights.sellerShare)}</strong>
                      <small>of cancellations</small>
                    </div>
                  </div>
                </section>
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
