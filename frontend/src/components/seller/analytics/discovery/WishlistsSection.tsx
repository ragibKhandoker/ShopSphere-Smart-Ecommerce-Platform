import { Heart, HeartCrack, HeartPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { adminApi } from '../../../../api/adminApi.ts';
import { sellerAnalyticsApi, type WishlistFilters } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery } from '../../../../types/analytics.ts';
import type { DiscoveryScope, WishlistAnalytics, WishlistAnalyticsSort } from '../../../../types/discovery.ts';
import { bucketLabel, formatCount } from '../../../../utils/dashboard.ts';
import { comparable, dhakaDateTime, priceText, sortsFor, WISHLIST_SORTS } from '../../../../utils/productDiscovery.ts';
import { formatDayRange } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import Pager from '../../../common/Pager.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import { GrowthCell, ProductCell } from '../performance/BestSellersSection.tsx';
import { Delta, Kpi, KpiSkeletons, PairBars, RankBars } from '../performance/PerformanceCharts.tsx';
import { categoryChoices, Choice, Optional, productChoices } from '../performance/RankingControls.tsx';
import CsvButton from './CsvButton.tsx';
import DiscoveryInsights from './DiscoveryInsights.tsx';

const LIMIT = 10;

// Section D: the most wishlisted products, of the shop or (scope 'platform', admins) of every shop. "In wishlists now" is
// the wishlists as they are (whenever a product was saved); additions, removals and customers are what happened in the
// period, so with all time chosen the additions are the historical total. Saving a product again after removing it is
// another addition, never another entry.
export default function WishlistsSection({ query, queryKey, scope = 'shop' }: { query: AnalyticsQuery; queryKey: string; scope?: DiscoveryScope }) {
  const platform = scope === 'platform';
  const compare = comparable(query);
  const [sort, setSort] = useState<WishlistAnalyticsSort>('active');
  useEffect(() => {
    if (!compare && sort === 'growth') setSort('active');
  }, [compare, sort]);
  const [product, setProduct] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const filters: WishlistFilters = { sort, product: product || undefined, category: category || undefined, page, limit: LIMIT };
  const load = platform ? adminApi.mostWishlisted : sellerAnalyticsApi.wishlists;
  const section = useSection<WishlistAnalytics>(() => load(query, filters).then((r) => r.analytics), `${scope}|${queryKey}|${sort}|${product}|${category}|${page}`);
  const a = section.data;
  const vs = a ? `vs ${formatDayRange(a.period.previousFirstDay, a.period.previousLastDay)}` : '';
  const filtered = Boolean(product || category);
  const { page: _p, limit: _l, ...csvFilters } = filters;
  const download = () => (platform ? adminApi.exportProducts(query, 'wishlists', { ...csvFilters }) : sellerAnalyticsApi.exportDiscovery(query, 'wishlists', { ...csvFilters }));
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(1);
  };

  return (
    <div id="wishlists" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <Heart size={18} aria-hidden="true" /> Most wishlisted products
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <Choice
              label="Sort by"
              value={sort}
              options={sortsFor(WISHLIST_SORTS, query)}
              onChange={(v) => {
                setSort(v);
                setPage(1);
              }}
            />
            {!platform && <Optional label="Product" all="All products" value={product} options={productChoices(a?.products)} onChange={reset(setProduct)} />}
            <Optional label="Category" all="All categories" value={category} options={categoryChoices(a?.categories)} onChange={reset(setCategory)} />
          </div>
          <CsvButton download={download} label="wishlist activity" />
        </div>
      </div>

      {section.error && !a ? (
        <div className="dash-card">
          <Retry title="Wishlists" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && a ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!a ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title="In wishlists now"
                  icon={Heart}
                  tone="accent"
                  value={formatCount(a.totals.activeEntries)}
                  hint={
                    <span>
                      {formatCount(a.totals.productsWishlisted)} {platform ? 'products' : 'of your products'}
                      <MetricHelp label="In wishlists now">
                        {`${platform ? 'Products' : 'Your products'} in customers’ wishlists right now, whenever they were saved. Not limited to the period. Removing a product lowers this; its past additions stay.`}
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title={compare ? 'Additions' : 'Total additions'}
                  icon={HeartPlus}
                  tone="success"
                  value={formatCount(a.totals.additions)}
                  delta={compare ? <Delta value={a.totals.additionsChange} unit="%" good="up" label={vs} /> : undefined}
                  hint={<span>{compare ? 'times products were saved in this period' : 'times products were ever saved (since tracking began)'}</span>}
                />
                <Kpi title="Removals" icon={HeartCrack} tone="danger" value={formatCount(a.totals.removals)} hint={<span>taken out of wishlists in this period</span>} />
                <Kpi
                  title="Customers"
                  icon={Users}
                  tone="info"
                  value={formatCount(a.totals.uniqueCustomers)}
                  hint={
                    <span>
                      different customers who saved a product
                      <MetricHelp label="Customers">Counted without knowing who they are. Saving, removing and saving again is one customer.</MetricHelp>
                    </span>
                  }
                />
              </>
            )}
          </div>

          {a && (a.limitedByRetention || a.trackingSince) && (
            <p className="pd-note" role="note">
              {a.trackingSince && `Additions and removals are recorded since ${dhakaDateTime(a.trackingSince)}. `}
              {a.limitedByRetention && `They are kept for ${a.retentionDays} days, so the start of this period can’t be counted.`}
            </p>
          )}

          {a && !a.totals.activeEntries && !a.totals.additions && !a.totals.removals ? (
            <div className="dash-card">
              <div className="sa-empty">
                <Heart size={22} aria-hidden="true" />
                <strong>{filtered ? 'No wishlist activity matches these filters' : platform ? 'Nobody has wishlisted a product yet' : 'Nobody has wishlisted your products yet'}</strong>
                <span>{filtered ? 'Try another product or category.' : `When customers save ${platform ? 'products' : 'your products'}, the figures show here.`}</span>
              </div>
            </div>
          ) : (
            a && (
              <>
                <div className="dash-duo">
                  <ChartCard
                    title="Additions and removals"
                    subtitle="Products saved to and taken out of wishlists in each part of the period."
                    busy={section.loading}
                    table={
                      <table className="dash-table">
                        <thead>
                          <tr>
                            <th scope="col">{a.unit === 'month' ? 'Month' : a.unit === 'week' ? 'Week' : 'Day'}</th>
                            <th scope="col">Added</th>
                            <th scope="col">Removed</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...a.trend].reverse().map((t) => (
                            <tr key={t.start}>
                              <th scope="row">{bucketLabel(t.start, t.end, a.unit)}</th>
                              <td>{formatCount(t.additions)}</td>
                              <td>{formatCount(t.removals)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }
                  >
                    <div className="pd-legend" aria-hidden="true">
                      <span>
                        <i className="aa-key" style={{ background: 'var(--cat-3)' }} /> Added
                      </span>
                      <span>
                        <i className="aa-key" style={{ background: 'var(--cat-8)' }} /> Removed
                      </span>
                    </div>
                    <PairBars
                      points={a.trend}
                      series={[
                        { key: 'add', label: 'added', colour: 'var(--cat-3)', values: a.trend.map((t) => t.additions) },
                        { key: 'remove', label: 'removed', colour: 'var(--cat-8)', values: a.trend.map((t) => t.removals) },
                      ]}
                      unit={a.unit}
                      label="Wishlist additions and removals"
                      tick={(n) => formatCount(n)}
                      format={(n) => formatCount(n)}
                    />
                  </ChartCard>
                  <section className="dash-card" aria-labelledby="pd-wl-cats">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pd-wl-cats">By category</h3>
                        <p>In wishlists now, and the additions of this period.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <h4>In wishlists now</h4>
                      <RankBars
                        rows={a.byCategory.map((c) => ({ key: c.category, label: c.category, value: c.activeEntries }))}
                        format={formatCount}
                        label="Wishlist entries by category"
                        empty="Nothing in wishlists right now."
                        limit={5}
                      />
                    </div>
                    <div className="aa-panel">
                      <h4>Added in this period</h4>
                      <RankBars
                        rows={a.byCategory.map((c) => ({ key: c.category, label: c.category, value: c.additions, note: c.removals ? `${formatCount(c.removals)} removed` : undefined }))}
                        format={formatCount}
                        label="Wishlist additions by category"
                        empty="No additions in this period."
                        limit={5}
                      />
                    </div>
                  </section>
                </div>

                <section className={`dash-card ${section.loading ? 'is-busy' : ''}`} aria-labelledby="pd-wl-table">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pd-wl-table">Wishlists by product</h3>
                      <p>Products in wishlists now or saved or removed in this period.</p>
                    </div>
                  </header>
                  <div className="pd-stack">
                    <div className="aa-panel">
                      <h4>
                        {sort === 'least' ? 'Least wishlisted' : 'Most wishlisted'}
                        {a.page > 1 && <small className="aa-sub"> (this page)</small>}
                      </h4>
                      <RankBars
                        rows={a.rows.map((r) => ({ key: r.productId, label: r.title, value: r.activeEntries, note: r.additions ? `+${formatCount(r.additions)}` : undefined }))}
                        format={formatCount}
                        label="Most wishlisted products"
                        empty="Nothing in wishlists right now."
                      />
                    </div>
                    <div className="dash-table-wrap sa-table-wrap">
                      <table className="dash-table pa-table pd-table">
                        <thead>
                          <tr>
                            <th scope="col">#</th>
                            <th scope="col">Product</th>
                            <th scope="col">
                              In wishlists now
                              <MetricHelp label="In wishlists now">Customers who have it in their wishlist right now.</MetricHelp>
                            </th>
                            <th scope="col">
                              {compare ? 'Added' : 'Total added'}
                              <MetricHelp label="Added">{`Times it was saved ${compare ? 'in this period' : 'since tracking began'}. Removing it later doesn’t lower this; saving it again after removing counts again.`}</MetricHelp>
                            </th>
                            <th scope="col">Removed</th>
                            <th scope="col">Units sold</th>
                            <th scope="col">Price</th>
                            <th scope="col">Stock</th>
                            {compare && (
                              <th scope="col">
                                Growth
                                <MetricHelp label="Growth">Additions against the same length of time just before. “New” means nobody saved it then.</MetricHelp>
                              </th>
                            )}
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
                              <td>{formatCount(r.activeEntries)}</td>
                              <td>
                                {formatCount(r.additions)}
                                {r.uniqueCustomers > 0 && <small className="aa-sub"> by {formatCount(r.uniqueCustomers)}</small>}
                              </td>
                              <td>{formatCount(r.removals)}</td>
                              <td>{formatCount(r.unitsSold)}</td>
                              <td>{priceText(r.price)}</td>
                              <td className={r.stock !== null && r.stock <= 5 ? 'pa-low' : ''}>{r.stock === null ? '—' : r.stock === 0 ? 'Out of stock' : formatCount(r.stock)}</td>
                              {compare && (
                                <td>
                                  <GrowthCell value={r.growth} current={r.additions} />
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <Pager page={a.page} pages={a.pages} disabled={section.loading} onPage={setPage} />
                </section>

                <DiscoveryInsights insights={a.insights} id="pd-wl-insights" title="Wishlist insights" />
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
