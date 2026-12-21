import { Layers } from 'lucide-react';
import { useMemo, useState } from 'react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, CategoryAnalytics, CategoryLevel, CategoryPerformance, CategorySort } from '../../../../types/analytics.ts';
import { categoryColours } from '../../../../utils/advancedAnalytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { formatPercent } from '../../../../utils/sellerAnalytics.ts';
import MetricHelp from '../MetricHelp.tsx';
import { SectionBody, useSection } from '../Section.tsx';
import ExportButton from './ExportButton.tsx';

const SORTS: { value: CategorySort; label: string }[] = [
  { value: 'revenue', label: 'Highest revenue' },
  { value: 'units', label: 'Most units sold' },
  { value: 'orders', label: 'Most orders' },
  { value: 'average', label: 'Highest average' },
];

/** Ranked bars of one measure, one hue; the value is written at the end of each bar. */
function Bars({ rows, value, format, label }: { rows: CategoryPerformance[]; value: (c: CategoryPerformance) => number; format: (n: number) => string; label: string }) {
  const list = [...rows].filter((c) => value(c) > 0).sort((a, b) => value(b) - value(a)).slice(0, 8);
  const max = Math.max(...list.map(value), 1);
  if (!list.length) return <p className="sa-muted">Nothing sold in this period.</p>;
  return (
    <ul className="aa-bars" aria-label={label}>
      {list.map((c) => (
        <li key={c.categoryId ?? 'none'} className="aa-bars__row" title={`${c.path.join(' › ') || c.name}: ${format(value(c))}`}>
          <span className="aa-bars__label">{c.name}</span>
          <span className="aa-bars__track" aria-hidden="true">
            <span className="aa-bars__bar" style={{ width: `${(value(c) / max) * 100}%` }} />
          </span>
          <span className="aa-bars__value">{format(value(c))}</span>
        </li>
      ))}
    </ul>
  );
}

/** Share of sales by category: a donut with a legend that carries every name and number. */
function Distribution({ rows, colours }: { rows: CategoryPerformance[]; colours: Map<string, string> }) {
  const sold = rows.filter((c) => c.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const total = sold.reduce((n, c) => n + c.revenue, 0);
  const [active, setActive] = useState<string | null>(null);
  if (!total) return <p className="sa-muted">No sales to share out yet.</p>;
  const R = 62;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="aa-donut">
      <svg viewBox="0 0 160 160" width="160" height="160" aria-hidden="true" focusable="false">
        <circle cx="80" cy="80" r={R} fill="none" className="sa-donut__track" strokeWidth="24" />
        {sold.map((c) => {
          const key = c.categoryId ?? 'none';
          const len = (c.revenue / total) * C;
          const el = (
            <circle
              key={key}
              cx="80"
              cy="80"
              r={R}
              fill="none"
              stroke={colours.get(key)}
              strokeWidth={active === key ? 30 : 24}
              strokeDasharray={`${Math.max(len - (sold.length > 1 ? 2 : 0), 0.5)} ${C}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 80 80)"
              className={active && active !== key ? 'is-dim' : ''}
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <ul className="sa-legend">
        {sold.map((c) => {
          const key = c.categoryId ?? 'none';
          return (
            <li key={key} tabIndex={0} className={`sa-legend__row ${active === key ? 'is-active' : ''}`} onMouseEnter={() => setActive(key)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(key)} onBlur={() => setActive(null)}>
              <i className="sa-legend__key" style={{ background: colours.get(key) }} aria-hidden="true" />
              <span className="sa-legend__name">{c.name}</span>
              <span className="sa-legend__count">{formatPrice(c.revenue)}</span>
              <span className="sa-legend__pct">{formatPercent(c.share)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// Section 1: which categories bring the shop's business, from the products' real categories.
export default function CategorySection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [sort, setSort] = useState<CategorySort>('revenue');
  const [level, setLevel] = useState<CategoryLevel>('main');
  const section = useSection<CategoryAnalytics>(() => sellerAnalyticsApi.categories(query, sort, level).then((r) => r.analytics), `${queryKey}|${sort}|${level}`);
  const colours = useMemo(() => categoryColours(section.data?.categories ?? []), [section.data]);
  const d = section.data;

  return (
    <section id="categories" className={`dash-card aa-section ${section.loading && d ? 'is-busy' : ''}`} aria-labelledby="aa-cat-title" aria-busy={section.loading}>
      <header className="dash-card__head">
        <div>
          <h3 id="aa-cat-title">
            <Layers size={18} aria-hidden="true" /> Category performance
          </h3>
          <p>Which of your categories sell most. Paid orders only; cancelled and refunded items are left out.</p>
        </div>
        <ExportButton query={query} section="categories" extra={{ sort, level }} label="category performance" />
      </header>
      <div className="aa-controls">
        <div className="dash-view-toggle sa-sort" role="radiogroup" aria-label="Group products by">
          {(['main', 'exact'] as CategoryLevel[]).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={level === l} onClick={() => setLevel(l)}>
              {l === 'main' ? 'Main categories' : 'Subcategories'}
            </button>
          ))}
        </div>
        <label className="aa-select">
          <span>Sort by</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as CategorySort)}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <SectionBody section={section}>
        {(a) =>
          !a.categories.length ? (
            <div className="sa-empty">
              <Layers size={22} aria-hidden="true" />
              <strong>No categories yet</strong>
              <span>Add products to your shop and their categories show here.</span>
            </div>
          ) : (
            <>
              <div className="aa-grid3">
                <div className="aa-panel">
                  <h4>Revenue by category</h4>
                  <Bars rows={a.categories} value={(c) => c.revenue} format={formatPrice} label="Revenue by category" />
                </div>
                <div className="aa-panel">
                  <h4>Units sold by category</h4>
                  <Bars rows={a.categories} value={(c) => c.unitsSold} format={formatCount} label="Units sold by category" />
                </div>
                <div className="aa-panel">
                  <h4>Share of sales</h4>
                  <Distribution rows={a.categories} colours={colours} />
                </div>
              </div>
              <div className="dash-table-wrap sa-table-wrap">
                <table className="dash-table aa-cat-table">
                  <thead>
                    <tr>
                      <th scope="col">Category</th>
                      <th scope="col">Products</th>
                      <th scope="col">Units sold</th>
                      <th scope="col">Orders</th>
                      <th scope="col">Sales</th>
                      <th scope="col">Share</th>
                      <th scope="col">
                        Avg. per product
                        <MetricHelp label="Average sales per product">Sales of the category divided by how many of your products are listed in it (archived products left out).</MetricHelp>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.categories.map((c) => (
                      <tr key={c.categoryId ?? 'none'}>
                        <th scope="row">
                          <span className="aa-cat">
                            <i style={{ background: colours.get(c.categoryId ?? 'none') }} aria-hidden="true" />
                            <span>
                              {c.name}
                              {c.path.length > 1 && <small>{c.path.slice(0, -1).join(' › ')}</small>}
                            </span>
                          </span>
                        </th>
                        <td>
                          {formatCount(c.products)}
                          {c.productsSold > 0 && <small className="aa-sub"> {formatCount(c.productsSold)} sold</small>}
                        </td>
                        <td>{formatCount(c.unitsSold)}</td>
                        <td>{formatCount(c.orders)}</td>
                        <td>{formatPrice(c.revenue)}</td>
                        <td>{formatPercent(c.share)}</td>
                        <td>{c.averagePerProduct === null ? '—' : formatPrice(c.averagePerProduct)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">All categories</th>
                      <td>{formatCount(a.totals.products)}</td>
                      <td>{formatCount(a.totals.unitsSold)}</td>
                      <td>{formatCount(a.totals.orders)}</td>
                      <td>{formatPrice(a.totals.revenue)}</td>
                      <td>{a.totals.revenue ? '100%' : '—'}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="aa-foot">
                Sales are at the price each item sold for, before coupons. An order with two products of a category counts once for it; the total counts each order once.
              </p>
            </>
          )
        }
      </SectionBody>
    </section>
  );
}
