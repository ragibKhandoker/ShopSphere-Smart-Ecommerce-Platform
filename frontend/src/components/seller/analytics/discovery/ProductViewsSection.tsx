import { Eye, Fingerprint, MousePointerClick, Package, ShoppingBag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { adminApi } from '../../../../api/adminApi.ts';
import { sellerAnalyticsApi, type ProductViewFilters } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery } from '../../../../types/analytics.ts';
import type { ConversionEstimate, DiscoveryDevice, DiscoveryScope, ProductViewAnalytics, ProductViewSort, ProductViewSource } from '../../../../types/discovery.ts';
import { bucketLabel, formatCount } from '../../../../utils/dashboard.ts';
import { comparable, conversionText, DEVICES, deviceLabel, priceText, PRODUCT_VIEW_SORTS, sortsFor, sourceLabel, VIEW_SOURCES } from '../../../../utils/productDiscovery.ts';
import { formatDayRange } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import Pager from '../../../common/Pager.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import { GrowthCell, ProductCell } from '../performance/BestSellersSection.tsx';
import { Delta, Kpi, KpiSkeletons, RankBars, TrendLines } from '../performance/PerformanceCharts.tsx';
import { categoryChoices, Choice, Optional, productChoices } from '../performance/RankingControls.tsx';
import CsvButton from './CsvButton.tsx';
import DiscoveryInsights from './DiscoveryInsights.tsx';

const LIMIT = 10;

function Conversion({ c }: { c: ConversionEstimate }) {
  if (c.rate === null) return <span className="sa-muted" title="No signed-in customer viewed it in this period">Not available</span>;
  return (
    <span className="pd-conv" title={`${c.buyers} of ${c.viewers} signed-in viewers bought it`}>
      ~{conversionText(c.rate)}
      <small>{c.reliable ? 'estimate' : `few viewers (${c.viewers})`}</small>
    </span>
  );
}

// Section C: the most viewed products, of the shop or (scope 'platform', admins) of every shop. Views: one per visitor
// per product per visit (repeats within the session window don't count again); unique views: different visitors. Only
// shoppers who allowed analytics; never bots, sellers or admins.
export default function ProductViewsSection({ query, queryKey, scope = 'shop' }: { query: AnalyticsQuery; queryKey: string; scope?: DiscoveryScope }) {
  const platform = scope === 'platform';
  const compare = comparable(query);
  const [sort, setSort] = useState<ProductViewSort>('views');
  // All time has nothing to compare with: a trending sort falls back to the most viewed.
  useEffect(() => {
    if (!compare && sort === 'growth') setSort('views');
  }, [compare, sort]);
  const [product, setProduct] = useState('');
  const [category, setCategory] = useState('');
  const [device, setDevice] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const filters: ProductViewFilters = {
    sort,
    product: product || undefined,
    category: category || undefined,
    device: (device || undefined) as DiscoveryDevice | undefined,
    source: (source || undefined) as ProductViewSource | undefined,
    page,
    limit: LIMIT,
  };
  const load = platform ? adminApi.mostViewed : sellerAnalyticsApi.productViews;
  const section = useSection<ProductViewAnalytics>(() => load(query, filters).then((r) => r.analytics), `${scope}|${queryKey}|${sort}|${product}|${category}|${device}|${source}|${page}`);
  const a = section.data;
  const vs = a ? `vs ${formatDayRange(a.period.previousFirstDay, a.period.previousLastDay)}` : '';
  const filtered = Boolean(product || category || device || source);
  const { page: _p, limit: _l, ...csvFilters } = filters;
  const download = () => (platform ? adminApi.exportProducts(query, 'product-views', { ...csvFilters }) : sellerAnalyticsApi.exportDiscovery(query, 'product-views', { ...csvFilters }));
  const delta = (value: number | null) => (compare ? <Delta value={value} unit="%" good="up" label={vs} /> : undefined);
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(1);
  };

  return (
    <div id="product-views" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <Eye size={18} aria-hidden="true" /> Most viewed products
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <Choice
              label="Sort by"
              value={sort}
              options={sortsFor(PRODUCT_VIEW_SORTS, query)}
              onChange={(v) => {
                setSort(v);
                setPage(1);
              }}
            />
            {!platform && <Optional label="Product" all="All products" value={product} options={productChoices(a?.products)} onChange={reset(setProduct)} />}
            <Optional label="Category" all="All categories" value={category} options={categoryChoices(a?.categories)} onChange={reset(setCategory)} />
            <Optional label="Device" all="All devices" value={device} options={DEVICES} onChange={reset(setDevice)} />
            <Optional label="Opened from" all="Anywhere" value={source} options={VIEW_SOURCES} onChange={reset(setSource)} />
          </div>
          <CsvButton download={download} label="product views" />
        </div>
      </div>

      {section.error && !a ? (
        <div className="dash-card">
          <Retry title="Product views" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && a ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!a ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title="Product views"
                  icon={Eye}
                  tone="info"
                  value={formatCount(a.totals.views)}
                  delta={delta(a.totals.viewsChange)}
                  hint={
                    <span>
                      repeat visits within {a.settings.sessionMinutes} min count once
                      <MetricHelp label="Product views">
                        Product pages opened by shoppers who allowed analytics. Reloading the page or coming back soon is the same visit. Bots, sellers and admins aren’t counted.
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Unique views"
                  icon={Fingerprint}
                  tone="primary"
                  value={formatCount(a.totals.uniqueViews)}
                  delta={delta(a.totals.uniqueChange)}
                  hint={<span>different visitors (people or browsers)</span>}
                />
                <Kpi title="Products viewed" icon={Package} tone="accent" value={formatCount(a.totals.productsViewed)} hint={<span>{platform ? 'products had views' : 'of your products had views'}</span>} />
                <Kpi
                  title="Conversion (estimate)"
                  icon={MousePointerClick}
                  tone="success"
                  value={a.totals.conversion.rate === null ? '—' : `~${conversionText(a.totals.conversion.rate)}`}
                  hint={
                    <span>
                      {a.totals.conversion.rate === null
                        ? 'no signed-in viewers yet'
                        : `${formatCount(a.totals.conversion.buyers)} of ${formatCount(a.totals.conversion.viewers)} signed-in viewers bought`}
                      <MetricHelp label="Conversion estimate">
                        Signed-in customers who viewed a product in this period and paid for it within the attribution window after viewing, out of those who viewed it. Guests can’t be followed to a purchase, so this is an estimate. It shows what happened, not that the view caused the purchase.
                      </MetricHelp>
                    </span>
                  }
                />
              </>
            )}
          </div>

          {a?.limitedByRetention && (
            <p className="pd-note pd-note--warn" role="note">
              Views are kept for {a.retentionDays} days, so the start of this period can’t be counted.
            </p>
          )}

          {a && !a.totals.views && !a.totals.previousViews ? (
            <div className="dash-card">
              <div className="sa-empty">
                <Eye size={22} aria-hidden="true" />
                <strong>{filtered ? 'No views match these filters' : 'No product views in this period'}</strong>
                <span>
                  {filtered
                    ? 'Try another product, category, device or page.'
                    : `Views are counted when shoppers who allowed analytics open ${platform ? 'product' : 'your product'} pages.`}
                </span>
              </div>
            </div>
          ) : (
            a && (
              <>
                <div className="dash-duo">
                  <ChartCard
                    title="Views over time"
                    subtitle="All views and different visitors in each part of the period."
                    busy={section.loading}
                    table={
                      <table className="dash-table">
                        <thead>
                          <tr>
                            <th scope="col">{a.unit === 'month' ? 'Month' : a.unit === 'week' ? 'Week' : 'Day'}</th>
                            <th scope="col">Views</th>
                            <th scope="col">Unique</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...a.trend].reverse().map((t) => (
                            <tr key={t.start}>
                              <th scope="row">{bucketLabel(t.start, t.end, a.unit)}</th>
                              <td>{formatCount(t.views)}</td>
                              <td>{formatCount(t.uniqueViews)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }
                  >
                    <div className="pd-legend" aria-hidden="true">
                      <span>
                        <i className="aa-key" style={{ background: 'var(--cat-1)' }} /> Views
                      </span>
                      <span>
                        <i className="aa-key" style={{ background: 'var(--cat-2)' }} /> Unique views
                      </span>
                    </div>
                    <TrendLines
                      points={a.trend}
                      series={[
                        { key: 'views', label: 'views', colour: 'var(--cat-1)', values: a.trend.map((t) => t.views) },
                        { key: 'unique', label: 'unique views', colour: 'var(--cat-2)', values: a.trend.map((t) => t.uniqueViews) },
                      ]}
                      unit={a.unit}
                      label="Views and unique views"
                      tick={(n) => formatCount(n)}
                      format={(n) => formatCount(n)}
                      integer
                    />
                  </ChartCard>
                  <section className="dash-card" aria-labelledby="pd-pv-where">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pd-pv-where">Where views come from</h3>
                        <p>By category, the page the product was opened from, and the device.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <h4>By category</h4>
                      <RankBars
                        rows={a.byCategory.map((c) => ({ key: c.category, label: c.category, value: c.views, note: `${formatCount(c.uniqueViews)} unique` }))}
                        format={formatCount}
                        label="Views by category"
                        empty="No views in this period."
                        limit={5}
                      />
                    </div>
                    <div className="pd-two">
                      <div className="aa-panel">
                        <h4>Opened from</h4>
                        <RankBars rows={a.bySource.map((s) => ({ key: s.source, label: sourceLabel(s.source), value: s.views }))} format={formatCount} label="Views by source" empty="No views in this period." limit={5} />
                      </div>
                      <div className="aa-panel">
                        <h4>Device</h4>
                        <RankBars rows={a.byDevice.map((d) => ({ key: d.device, label: deviceLabel(d.device), value: d.views }))} format={formatCount} label="Views by device" empty="No views in this period." />
                      </div>
                    </div>
                  </section>
                </div>

                <section className={`dash-card ${section.loading ? 'is-busy' : ''}`} aria-labelledby="pd-pv-table">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pd-pv-table">Views by product</h3>
                      <p>Products viewed in this period. Wishlists and stock are as they are now; units sold are this period’s paid orders.</p>
                    </div>
                  </header>
                  {a.rows.length ? (
                    <div className="pd-stack">
                      <div className="aa-panel">
                        <h4>
                          {sort === 'least' ? 'Least viewed' : 'Top viewed'}{a.page > 1 && <small className="aa-sub"> (this page)</small>}
                        </h4>
                        <RankBars
                          rows={a.rows.map((r) => ({ key: r.productId, label: r.title, value: r.views, note: `${formatCount(r.uniqueViews)} unique` }))}
                          format={formatCount}
                          label="Most viewed products"
                          empty="No views in this period."
                        />
                      </div>
                      <div className="dash-table-wrap sa-table-wrap">
                        <table className="dash-table pa-table pd-table">
                          <thead>
                            <tr>
                              <th scope="col">#</th>
                              <th scope="col">Product</th>
                              <th scope="col">Views</th>
                              <th scope="col">Unique</th>
                              <th scope="col">In wishlists</th>
                              <th scope="col">Units sold</th>
                              <th scope="col">
                                Conversion
                                <MetricHelp label="Conversion">
                                  Estimated: signed-in viewers who paid for the product within the attribution window after viewing it, out of all signed-in viewers. With few viewers it is marked as such.
                                </MetricHelp>
                              </th>
                              <th scope="col">Price</th>
                              <th scope="col">Stock</th>
                              {compare && <th scope="col">Growth</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {a.rows.map((r, i) => (
                              <tr key={r.productId}>
                                <td className="pa-rank">{(a.page - 1) * LIMIT + i + 1}</td>
                                <th scope="row">
                                  <ProductCell p={r} />
                                  {!r.listed && <span className="pd-badge">{r.stock === null ? (platform ? 'Deleted' : 'No longer yours') : 'Not listed'}</span>}
                                </th>
                                <td>{formatCount(r.views)}</td>
                                <td>{formatCount(r.uniqueViews)}</td>
                                <td>{formatCount(r.wishlistActive)}</td>
                                <td>{formatCount(r.unitsSold)}</td>
                                <td>
                                  <Conversion c={r.conversion} />
                                </td>
                                <td>{priceText(r.price)}</td>
                                <td className={r.stock !== null && r.stock <= 5 ? 'pa-low' : ''}>{r.stock === null ? '—' : r.stock === 0 ? 'Out of stock' : formatCount(r.stock)}</td>
                                {compare && (
                                  <td>
                                    <GrowthCell value={r.growth} current={r.views} />
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="sa-empty">
                      <ShoppingBag size={22} aria-hidden="true" />
                      <strong>No views in this period</strong>
                      <span>{platform ? 'Products had views' : 'Your products had views'} in the period before, but none in this one.</span>
                    </div>
                  )}
                  <Pager page={a.page} pages={a.pages} disabled={section.loading} onPage={setPage} />
                  <p className="pd-note">
                    Conversion counts a purchase within {a.settings.attributionDays} days of viewing; below {a.settings.minConversionSample} signed-in viewers a rate is marked as
                    based on few viewers.
                  </p>
                </section>

                <DiscoveryInsights insights={a.insights} id="pd-pv-insights" title="View insights" />
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
