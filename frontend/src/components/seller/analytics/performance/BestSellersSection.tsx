import { Package, Star, Trophy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, BestSellers, BestSellerSort, ProductPerformance } from '../../../../types/analytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { BEST_SELLER_SORTS, growthText } from '../../../../utils/performanceAnalytics.ts';
import Pager from '../../../common/Pager.tsx';
import ItemPhoto from '../../../orders/ItemPhoto.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { SectionBody, useSection } from '../Section.tsx';
import ExportButton from '../advanced/ExportButton.tsx';
import { categoryChoices, Choice, Optional } from './RankingControls.tsx';
import { RankBars } from './PerformanceCharts.tsx';

const LIMIT = 10;

const MEASURE: Record<BestSellerSort, { label: string; value: (p: ProductPerformance) => number; format: (n: number) => string }> = {
  units: { label: 'Units sold', value: (p) => p.unitsSold, format: formatCount },
  revenue: { label: 'Revenue', value: (p) => p.revenue, format: formatPrice },
  orders: { label: 'Orders', value: (p) => p.orders, format: formatCount },
  growth: { label: 'Units sold', value: (p) => p.unitsSold, format: formatCount },
};

export function ProductCell({ p }: { p: Pick<ProductPerformance, 'productId' | 'title' | 'image' | 'category'> }) {
  return (
    <span className="pa-product">
      <ItemPhoto image={p.image} size={40} />
      <span>
        <Link to={`/product/${p.productId}`}>{p.title}</Link>
        <small>{p.category ?? 'No category'}</small>
      </span>
    </span>
  );
}

export function GrowthCell({ value, current }: { value: number | null; current: number }) {
  const tone = value === null ? (current > 0 ? 'up' : 'flat') : value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
  return <span className={`pa-growth pa-growth--${tone}`}>{growthText(value, current)}</span>;
}

// Section A: the products customers buy most, by units kept (cancelled and returned ones left out).
export default function BestSellersSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [sort, setSort] = useState<BestSellerSort>('units');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const section = useSection<BestSellers>(
    () => sellerAnalyticsApi.bestSellers(query, { sort, category: category || undefined, page, limit: LIMIT }).then((r) => r.analytics),
    `${queryKey}|${sort}|${category}|${page}`,
  );
  const d = section.data;
  const measure = MEASURE[sort];

  return (
    <section id="best-sellers" className={`dash-card aa-section ${section.loading && d ? 'is-busy' : ''}`} aria-labelledby="pa-best-title" aria-busy={section.loading}>
      <header className="dash-card__head">
        <div>
          <h3 id="pa-best-title">
            <Trophy size={18} aria-hidden="true" /> Best-selling products
          </h3>
          <p>What customers buy most from your shop. Paid orders only; cancelled and returned units don’t count.</p>
        </div>
        <ExportButton query={query} section="best-sellers" extra={{ sort, category: category || undefined }} label="best-selling products" />
      </header>
      <div className="aa-controls">
        <Choice
          label="Sort by"
          value={sort}
          options={BEST_SELLER_SORTS}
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
              <Package size={22} aria-hidden="true" />
              <strong>No sales in this period</strong>
              <span>{category ? 'Nothing in this category sold. Try all categories or a longer period.' : 'Once paid orders come in, your best sellers show here.'}</span>
            </div>
          ) : (
            <>
              <div className="pa-figures">
                <div className="dash-figure">
                  <span>Units sold</span>
                  <strong>{formatCount(a.totals.unitsSold)}</strong>
                  {a.totals.returnedUnits > 0 && <small>{formatCount(a.totals.returnedUnits)} returned</small>}
                </div>
                <div className="dash-figure">
                  <span>Revenue</span>
                  <strong>{formatPrice(a.totals.revenue)}</strong>
                  <small>before coupons</small>
                </div>
                <div className="dash-figure">
                  <span>Orders</span>
                  <strong>{formatCount(a.totals.orders)}</strong>
                  <small>each counted once</small>
                </div>
                <div className="dash-figure">
                  <span>Products sold</span>
                  <strong>{formatCount(a.total)}</strong>
                </div>
              </div>
              <div className="pa-split">
                <div className="aa-panel">
                  <h4>
                    {sort === 'growth' ? 'Fastest growing' : `Top by ${measure.label.toLowerCase()}`}
                    {a.page > 1 && <small className="aa-sub"> (this page)</small>}
                  </h4>
                  <RankBars
                    rows={a.products.map((p) => ({ key: p.productId, label: p.title, value: measure.value(p), note: sort === 'growth' ? growthText(p.unitsGrowth, p.unitsSold) : undefined }))}
                    format={measure.format}
                    label={`Best sellers by ${measure.label.toLowerCase()}`}
                    empty="Nothing sold in this period."
                  />
                </div>
                <div className="dash-table-wrap sa-table-wrap">
                  <table className="dash-table pa-table">
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col">Product</th>
                        <th scope="col">Units sold</th>
                        <th scope="col">Orders</th>
                        <th scope="col">Revenue</th>
                        <th scope="col">Stock</th>
                        <th scope="col">Rating</th>
                        <th scope="col">
                          Growth
                          <MetricHelp label="Growth">Units sold against the same length of time just before. “New” means nothing sold then.</MetricHelp>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.products.map((p, i) => (
                        <tr key={p.productId}>
                          <td className="pa-rank">{(a.page - 1) * LIMIT + i + 1}</td>
                          <th scope="row">
                            <ProductCell p={p} />
                          </th>
                          <td>
                            {formatCount(p.unitsSold)}
                            {p.returnedUnits > 0 && <small className="aa-sub"> {formatCount(p.returnedUnits)} returned</small>}
                          </td>
                          <td>{formatCount(p.orders)}</td>
                          <td>{formatPrice(p.revenue)}</td>
                          <td className={p.stock !== null && p.stock <= 5 ? 'pa-low' : ''}>{p.stock === null ? '—' : formatCount(p.stock)}</td>
                          <td>
                            {p.rating === null ? (
                              <span className="sa-muted">No reviews</span>
                            ) : (
                              <span className="pa-rating">
                                <Star size={13} aria-hidden="true" /> {p.rating.toLocaleString('en-IN', { maximumFractionDigits: 1 })} <small>({formatCount(p.reviews)})</small>
                              </span>
                            )}
                          </td>
                          <td>
                            <GrowthCell value={p.unitsGrowth} current={p.unitsSold} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <Pager page={a.page} pages={a.pages} disabled={section.loading} onPage={setPage} />
            </>
          )
        }
      </SectionBody>
    </section>
  );
}
