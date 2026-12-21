import { Banknote, ClipboardList, Layers, Lightbulb, PackageCheck, ShieldCheck, TrendingDown, TrendingUp, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, ReturnAnalytics } from '../../../../types/analytics.ts';
import type { ReturnStatus } from '../../../../types/returns.ts';
import { bucketLabel, formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { rateText, RETURN_FILTERS, unitsText } from '../../../../utils/performanceAnalytics.ts';
import { formatDayRange, formatPercent } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import ExportButton from '../advanced/ExportButton.tsx';
import { ProductCell } from './BestSellersSection.tsx';
import { Delta, Kpi, KpiSkeletons, RankBars, TrendLines } from './PerformanceCharts.tsx';
import { categoryChoices, Optional, productChoices } from './RankingControls.tsx';

const pts = (a: number | null, b: number | null) => (a !== null && b !== null ? Math.round((a - b) * 10) / 10 : null);

// Section D: of the units sold in the period, what came back. Only completed returns count as returned; requests
// that are waiting, approved or rejected are counted as requests. Refunds of cancelled items are shown apart.
export default function ReturnsSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [status, setStatus] = useState('');
  const [product, setProduct] = useState('');
  const [category, setCategory] = useState('');
  const filters = { status: (status || undefined) as ReturnStatus | undefined, product: product || undefined, category: category || undefined };
  const section = useSection<ReturnAnalytics>(() => sellerAnalyticsApi.returns(query, filters).then((r) => r.analytics), `${queryKey}|${status}|${product}|${category}`);
  const r = section.data;
  const vs = r ? `vs ${formatDayRange(r.period.previousFirstDay, r.period.previousLastDay)}` : '';
  const filtered = Boolean(status || product || category);

  return (
    <div id="returns" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <Undo2 size={18} aria-hidden="true" /> Returns
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <Optional label="Request status" all="Any status" value={status} options={RETURN_FILTERS} onChange={setStatus} />
            <Optional label="Product" all="All products" value={product} options={productChoices(r?.options.products)} onChange={setProduct} />
            <Optional label="Category" all="All categories" value={category} options={categoryChoices(r?.options.categories)} onChange={setCategory} />
          </div>
          <ExportButton query={query} section="returns" extra={filters} label="returns" />
        </div>
      </div>

      {section.error && !r ? (
        <div className="dash-card">
          <Retry title="Returns" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && r ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!r ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title="Return rate (units)"
                  icon={Undo2}
                  tone="danger"
                  value={rateText(r.current.rate)}
                  delta={<Delta value={pts(r.current.rate, r.previous.rate)} unit="pt" good="down" label={vs} />}
                  hint={
                    <span>
                      {formatCount(r.current.returnedUnits)} of {formatCount(r.current.soldUnits)} units came back
                      <MetricHelp label="Unit return rate">
                        Units returned (completed returns only) out of the units sold in this period, after cancellations. Lower is better.
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Orders with a return"
                  icon={PackageCheck}
                  tone="warning"
                  value={rateText(r.current.orderRate)}
                  hint={
                    <span>
                      {formatCount(r.current.ordersWithReturns)} of {formatCount(r.current.orders)} orders
                      <MetricHelp label="Order return rate">Orders in which at least one of your units came back, out of your paid orders in this period.</MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Return requests"
                  icon={ClipboardList}
                  tone="info"
                  value={formatCount(r.requests.total)}
                  hint={
                    <span>
                      {formatCount(r.requests.requested)} waiting · {formatCount(r.requests.approved)} approved · {formatCount(r.requests.rejected)} rejected · {formatCount(r.requests.completed)} done
                    </span>
                  }
                />
                <Kpi
                  title="Refunded for returns"
                  icon={Banknote}
                  tone="accent"
                  value={formatPrice(r.refunds.returns)}
                  hint={
                    <span>
                      {formatPrice(r.refunds.withoutReturn)} more refunded for cancelled items
                      <MetricHelp label="Refunds">
                        What ShopSphere sent back for your completed returns, less coupon shares. Refunds of items cancelled after payment are a different thing: nothing came back, so they are shown apart.
                      </MetricHelp>
                    </span>
                  }
                />
              </>
            )}
          </div>

          {r && !r.current.soldUnits && !r.requests.total ? (
            <div className="dash-card">
              <div className="sa-empty">
                <ShieldCheck size={22} aria-hidden="true" />
                <strong>{filtered ? 'Nothing matches these filters' : 'No sales in this period'}</strong>
                <span>{filtered ? 'Try another status, product or category.' : 'Return figures show once paid orders come in.'}</span>
              </div>
            </div>
          ) : (
            r && (
              <>
                <div className="dash-duo">
                  <ChartCard
                    title="Return rate over time"
                    subtitle="Units returned out of the units sold in each part of the period (by the day they were paid for)."
                    busy={section.loading}
                    table={
                      <table className="dash-table">
                        <thead>
                          <tr>
                            <th scope="col">{r.unit === 'month' ? 'Month' : r.unit === 'week' ? 'Week' : 'Day'}</th>
                            <th scope="col">Sold</th>
                            <th scope="col">Returned</th>
                            <th scope="col">Rate</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...r.trend].reverse().map((t) => (
                            <tr key={t.start}>
                              <th scope="row">{bucketLabel(t.start, t.end, r.unit)}</th>
                              <td>{formatCount(t.soldUnits)}</td>
                              <td>{formatCount(t.returnedUnits)}</td>
                              <td>{rateText(t.rate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }
                  >
                    <TrendLines
                      points={r.trend}
                      series={[{ key: 'rate', label: 'returned', colour: 'var(--cat-2)', values: r.trend.map((t) => t.rate ?? 0) }]}
                      unit={r.unit}
                      label="Return rate"
                      tick={(n) => `${n}%`}
                      format={(n, _s, i) => `${formatPercent(n)} (${formatCount(r.trend[i].returnedUnits)} of ${formatCount(r.trend[i].soldUnits)})`}
                      min={10}
                    />
                  </ChartCard>
                  <section className="dash-card" aria-labelledby="pa-rt-why">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-rt-why">Requests</h3>
                        <p>Every return request on your items sold in this period, whatever happened to it.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <h4>By reason</h4>
                      <RankBars rows={r.byReason.map((b) => ({ key: b.key, label: b.label, value: b.count, note: unitsText(b.units) }))} format={formatCount} label="Return requests by reason" empty="No return requests in this period." />
                    </div>
                    <div className="aa-panel">
                      <h4>By status</h4>
                      <RankBars rows={r.byStatus.map((b) => ({ key: b.key, label: b.label, value: b.count, note: unitsText(b.units) }))} format={formatCount} label="Return requests by status" empty="No return requests in this period." />
                    </div>
                    {r.requests.requested + r.requests.approved > 0 && (
                      <p className="aa-foot">
                        {formatCount(r.requests.requested + r.requests.approved)} still open: answer them on the{' '}
                        <Link to="/seller/orders">order pages</Link>.
                      </p>
                    )}
                  </section>
                </div>

                <div className="dash-duo">
                  <section className="dash-card" aria-labelledby="pa-rt-products">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-rt-products">Products by returns</h3>
                        <p>Units returned out of units sold, most returned first.</p>
                      </div>
                    </header>
                    {r.products.length ? (
                      <div className="dash-table-wrap sa-table-wrap">
                        <table className="dash-table pa-table">
                          <thead>
                            <tr>
                              <th scope="col">Product</th>
                              <th scope="col">Sold</th>
                              <th scope="col">Returned</th>
                              <th scope="col">Rate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.products.slice(0, 10).map((p) => (
                              <tr key={p.id}>
                                <th scope="row">
                                  <ProductCell p={{ productId: p.id, title: p.title, image: p.image, category: p.category }} />
                                </th>
                                <td>{formatCount(p.soldUnits)}</td>
                                <td>{formatCount(p.returnedUnits)}</td>
                                <td className={p.rate !== null && p.rate >= 10 ? 'pa-low' : ''}>{rateText(p.rate)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="sa-muted">Nothing sold in this period.</p>
                    )}
                  </section>
                  <section className="dash-card" aria-labelledby="pa-rt-cats">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-rt-cats">Return rate by category</h3>
                        <p>Units returned out of units sold in each category.</p>
                      </div>
                    </header>
                    <RankBars
                      rows={r.byCategory.map((b) => ({ key: b.key, label: b.label, value: b.rate ?? 0, note: `${formatCount(b.units)} of ${formatCount(b.soldUnits)}` }))}
                      format={formatPercent}
                      label="Return rate by category"
                      empty="No units came back in this period."
                    />
                  </section>
                </div>

                <section className="dash-card" aria-labelledby="pa-rt-insights">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pa-rt-insights">
                        <Lightbulb size={18} aria-hidden="true" /> What stands out
                      </h3>
                    </div>
                  </header>
                  <div className="aa-insights pa-insights">
                    <div className="aa-insight">
                      <Undo2 size={18} aria-hidden="true" />
                      <span>Most returned</span>
                      <strong>{r.insights.mostReturned ?? '—'}</strong>
                    </div>
                    <div className="aa-insight">
                      <TrendingUp size={18} aria-hidden="true" />
                      <span>Highest return rate</span>
                      <strong>{r.insights.highestRate ?? '—'}</strong>
                    </div>
                    <div className="aa-insight">
                      <TrendingDown size={18} aria-hidden="true" />
                      <span>Lowest return rate</span>
                      <strong>{r.insights.lowestRate ?? '—'}</strong>
                    </div>
                    <div className="aa-insight">
                      <Layers size={18} aria-hidden="true" />
                      <span>Category with most returns</span>
                      <strong>{r.insights.worstCategory ?? '—'}</strong>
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
