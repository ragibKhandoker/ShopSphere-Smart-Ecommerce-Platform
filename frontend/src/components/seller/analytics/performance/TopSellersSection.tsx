import { BarChart3, Medal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, ProductTrends, TopSellers, TopSellerSort } from '../../../../types/analytics.ts';
import { bucketLabel, formatCount, formatTakaCompact } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { COMPARE_MAX, compareColours, rateText, TOP_SELLER_SORTS, unitsText } from '../../../../utils/performanceAnalytics.ts';
import { formatPercent } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import Pager from '../../../common/Pager.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { SectionBody, useSection } from '../Section.tsx';
import ExportButton from '../advanced/ExportButton.tsx';
import { GrowthCell, ProductCell } from './BestSellersSection.tsx';
import { TrendLines } from './PerformanceCharts.tsx';
import { categoryChoices, Choice, Optional } from './RankingControls.tsx';

const LIMIT = 10;

/** The chosen products over the period: revenue or units, one line each. */
function Comparison({ query, queryKey, ids, colours }: { query: AnalyticsQuery; queryKey: string; ids: string[]; colours: Map<string, string> }) {
  const [measure, setMeasure] = useState<'revenue' | 'unitsSold'>('revenue');
  const section = useSection<ProductTrends | null>(
    () => (ids.length ? sellerAnalyticsApi.productTrends(query, ids).then((r) => r.analytics) : Promise.resolve(null)),
    `${queryKey}|${ids.join(',')}`,
  );
  const t = section.data;
  const series = (t?.products ?? []).map((p) => ({ key: p.id, label: p.title, colour: colours.get(p.id) ?? 'var(--cat-other)', values: p.points.map((x) => x[measure]) }));
  const money = measure === 'revenue';
  return (
    <ChartCard
      title="Compare products"
      subtitle={`Tick up to ${COMPARE_MAX} products in the table to see them side by side over the period.`}
      busy={section.loading}
      className="pa-compare"
      figures={
        <div className="pa-compare__head">
          <div className="dash-view-toggle sa-sort" role="radiogroup" aria-label="Compare by">
            {(['revenue', 'unitsSold'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={measure === m} onClick={() => setMeasure(m)}>
                {m === 'revenue' ? 'Revenue' : 'Units'}
              </button>
            ))}
          </div>
          {series.length > 0 && (
            <ul className="aa-keys" aria-label="Legend">
              {series.map((s) => (
                <li key={s.key}>
                  <i className="aa-key" style={{ background: s.colour }} aria-hidden="true" /> {s.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      }
      table={
        t && t.products.length > 0 ? (
          <table className="dash-table">
            <thead>
              <tr>
                <th scope="col">{t.unit === 'month' ? 'Month' : t.unit === 'week' ? 'Week' : 'Day'}</th>
                {t.products.map((p) => (
                  <th key={p.id} scope="col">
                    {p.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.products[0].points.map((pt, i) => (
                <tr key={pt.start}>
                  <th scope="row">{bucketLabel(pt.start, pt.end, t.unit)}</th>
                  {t.products.map((p) => (
                    <td key={p.id}>{money ? formatPrice(p.points[i].revenue) : formatCount(p.points[i].unitsSold)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : undefined
      }
    >
      {!ids.length ? (
        <p className="sa-muted">Tick products in the table above to compare them.</p>
      ) : section.error && !t ? (
        <p className="sa-muted">
          Couldn’t load the comparison.{' '}
          <button type="button" className="link-button" onClick={section.reload}>
            Try again
          </button>
        </p>
      ) : !t ? (
        <span className="skeleton" style={{ display: 'block', width: '100%', height: 240, borderRadius: 12 }} />
      ) : (
        <TrendLines
          points={t.products[0]?.points ?? []}
          series={series}
          unit={t.unit}
          label={money ? 'Revenue of the chosen products' : 'Units sold of the chosen products'}
          tick={money ? formatTakaCompact : formatCount}
          format={(n) => (money ? formatPrice(n) : unitsText(n))}
          integer={!money}
        />
      )}
    </ChartCard>
  );
}

// Section B: the products that bring the most business, with return rate and growth, and a comparison chart.
// Same figures as the best sellers (one aggregation on the server), ranked by commercial results.
export default function TopSellersSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [sort, setSort] = useState<TopSellerSort>('revenue');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  // Five colour slots: a product keeps its slot (and colour) while it stays chosen.
  const [slots, setSlots] = useState<(string | null)[] | null>(null);
  const section = useSection<TopSellers>(
    () => sellerAnalyticsApi.topSellers(query, { sort, category: category || undefined, page, limit: LIMIT }).then((r) => r.analytics),
    `${queryKey}|${sort}|${category}|${page}`,
  );
  const d = section.data;

  // At first the three biggest are compared; after a tick the seller's choice stays.
  useEffect(() => {
    if (slots === null && d) setSlots(Array.from({ length: COMPARE_MAX }, (_, i) => d.products[i < 3 ? i : -1]?.productId ?? null));
  }, [d, slots]);
  const ids = useMemo(() => (slots ?? []).filter((x): x is string => x !== null), [slots]);
  const full = ids.length >= COMPARE_MAX;
  const toggle = (id: string) =>
    setSlots((current) => {
      const s = [...(current ?? Array<string | null>(COMPARE_MAX).fill(null))];
      const at = s.indexOf(id);
      if (at >= 0) s[at] = null;
      else if (s.includes(null)) s[s.indexOf(null)] = id;
      return s;
    });
  const colours = compareColours(slots ?? []);

  return (
    <div id="top-sellers" className="aa-section aa-stack">
      <section className={`dash-card ${section.loading && d ? 'is-busy' : ''}`} aria-labelledby="pa-top-title" aria-busy={section.loading}>
        <header className="dash-card__head">
          <div>
            <h3 id="pa-top-title">
              <Medal size={18} aria-hidden="true" /> Top-performing products
            </h3>
            <p>Your products by the business they bring: revenue, share, returns and growth.</p>
          </div>
          <ExportButton query={query} section="top-sellers" extra={{ sort, category: category || undefined }} label="top-performing products" />
        </header>
        <div className="aa-controls">
          <Choice
            label="Sort by"
            value={sort}
            options={TOP_SELLER_SORTS}
            onChange={(v) => {
              setSort(v);
              setPage(1);
            }}
          />
          <Optional
            label="Category"
            all="All categories"
            value={category}
            options={categoryChoices(d?.categories)}
            onChange={(v) => {
              setCategory(v);
              setPage(1);
            }}
          />
        </div>
        <SectionBody section={section}>
          {(a) =>
            !a.products.length ? (
              <div className="sa-empty">
                <BarChart3 size={22} aria-hidden="true" />
                <strong>No sales in this period</strong>
                <span>Your top products show here once paid orders come in.</span>
              </div>
            ) : (
              <>
                <div className="dash-table-wrap sa-table-wrap">
                  <table className="dash-table pa-table">
                    <thead>
                      <tr>
                        <th scope="col">
                          <span className="sr-only">Compare</span>
                        </th>
                        <th scope="col">Product</th>
                        <th scope="col">Revenue</th>
                        <th scope="col">
                          Share
                          <MetricHelp label="Share of revenue">This product’s part of your revenue from all products in the period.</MetricHelp>
                        </th>
                        <th scope="col">Units</th>
                        <th scope="col">Orders</th>
                        <th scope="col">Avg. price</th>
                        <th scope="col">
                          Return rate
                          <MetricHelp label="Return rate">Units that came back (completed returns) out of the units sold. Requests that were rejected or are still open don’t count.</MetricHelp>
                        </th>
                        <th scope="col">Growth</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.products.map((p) => {
                        const on = ids.includes(p.productId);
                        return (
                          <tr key={p.productId} className={on ? 'is-compared' : ''}>
                            <td>
                              <label className="pa-check" title={on ? 'Remove from the comparison' : full ? `Up to ${COMPARE_MAX} products: untick one first` : 'Add to the comparison'}>
                                <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(p.productId)} aria-label={`Compare ${p.title}`} />
                                {on && <i style={{ background: colours.get(p.productId) }} aria-hidden="true" />}
                              </label>
                            </td>
                            <th scope="row">
                              <ProductCell p={p} />
                            </th>
                            <td>{formatPrice(p.revenue)}</td>
                            <td>
                              <span className="pa-share">
                                <span className="pa-share__bar" aria-hidden="true">
                                  <span style={{ width: `${Math.min(p.share, 100)}%` }} />
                                </span>
                                {formatPercent(p.share)}
                              </span>
                            </td>
                            <td>{formatCount(p.unitsSold)}</td>
                            <td>{formatCount(p.orders)}</td>
                            <td>{p.averagePrice === null ? '—' : formatPrice(p.averagePrice)}</td>
                            <td className={p.returnRate !== null && p.returnRate >= 10 ? 'pa-low' : ''}>{rateText(p.returnRate)}</td>
                            <td>
                              <GrowthCell value={p.revenueGrowth} current={p.revenue} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager page={a.page} pages={a.pages} disabled={section.loading} onPage={setPage} />
                <p className="aa-foot">Revenue is what customers kept, at the price it sold for, before coupons. Growth compares revenue with the same length of time just before.</p>
              </>
            )
          }
        </SectionBody>
      </section>
      {(d?.products.length ?? 0) > 0 && <Comparison query={query} queryKey={queryKey} ids={ids} colours={colours} />}
    </div>
  );
}
