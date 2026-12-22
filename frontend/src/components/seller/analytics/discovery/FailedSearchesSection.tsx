import { Clock, Lock, Search, SearchX, ShieldCheck, Sigma } from 'lucide-react';
import { useEffect, useState } from 'react';
import { adminApi } from '../../../../api/adminApi.ts';
import { sellerAnalyticsApi, type FailedSearchFilters } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery } from '../../../../types/analytics.ts';
import type { DiscoveryDevice, FailedSearchAnalytics, FailedSearchSort, SearchScope } from '../../../../types/discovery.ts';
import { bucketLabel, formatCount } from '../../../../utils/dashboard.ts';
import { rateText } from '../../../../utils/performanceAnalytics.ts';
import { comparable, DEVICES, dhakaDateTime, FAILED_SEARCH_SORTS, sortsFor } from '../../../../utils/productDiscovery.ts';
import { timeAgo } from '../../../../utils/relativeTime.ts';
import { formatDayRange } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import Pager from '../../../common/Pager.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import Sparkline from '../Sparkline.tsx';
import { GrowthCell } from '../performance/BestSellersSection.tsx';
import { Delta, Kpi, KpiSkeletons, RankBars, TrendLines } from '../performance/PerformanceCharts.tsx';
import { categoryChoices, Choice, Optional } from '../performance/RankingControls.tsx';
import CsvButton from './CsvButton.tsx';
import DiscoveryInsights from './DiscoveryInsights.tsx';

const LIMIT = 10;

/** Typing in the search box filters after a short pause, not on every key. */
function useDebounced(value: string, ms = 400) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

// Section B: searches that found nothing. For a shop, only the searches related to it (its products, categories or
// brands); the platform-wide list is the admins' (scope 'platform'). Queries only: never who searched.
export default function FailedSearchesSection({ query, queryKey, scope = 'shop' }: { query: AnalyticsQuery; queryKey: string; scope?: SearchScope }) {
  const compare = comparable(query);
  const [sort, setSort] = useState<FailedSearchSort>('frequent');
  useEffect(() => {
    if (!compare && sort === 'growth') setSort('frequent');
  }, [compare, sort]);
  const [category, setCategory] = useState('');
  const [device, setDevice] = useState('');
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim());
  useEffect(() => setPage(1), [q]);
  const filters: FailedSearchFilters = { sort, category: category || undefined, device: (device || undefined) as DiscoveryDevice | undefined, q: q || undefined, page, limit: LIMIT };
  const load = scope === 'platform' ? adminApi.failedSearches : sellerAnalyticsApi.failedSearches;
  const section = useSection<FailedSearchAnalytics>(() => load(query, filters).then((r) => r.analytics), `${queryKey}|${sort}|${category}|${device}|${q}|${page}`);
  const a = section.data;
  const vs = a ? `vs ${formatDayRange(a.period.previousFirstDay, a.period.previousLastDay)}` : '';
  const filtered = Boolean(category || device || q);
  const rateChange = a && a.totals.failedRate !== null && a.totals.previousFailedRate !== null ? Math.round((a.totals.failedRate - a.totals.previousFailedRate) * 10) / 10 : null;
  const { page: _p, limit: _l, ...csvFilters } = filters;
  const download = () =>
    scope === 'platform' ? adminApi.exportFailedSearches(query, csvFilters) : sellerAnalyticsApi.exportDiscovery(query, 'failed-searches', { ...csvFilters });
  const delta = (value: number | null, unit: '%' | 'pt' = '%') => (compare ? <Delta value={value} unit={unit} good="down" label={vs} /> : undefined);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  return (
    <div id="failed-searches" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <SearchX size={18} aria-hidden="true" /> Failed searches
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <label className="aa-select pd-search">
              <span>Search for</span>
              <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. charger" maxLength={80} />
            </label>
            <Choice label="Sort by" value={sort} options={sortsFor(FAILED_SEARCH_SORTS, query)} onChange={reset(setSort)} />
            <Optional label="Category" all="All categories" value={category} options={categoryChoices(a?.categories)} onChange={reset(setCategory)} />
            <Optional label="Device" all="All devices" value={device} options={DEVICES} onChange={reset(setDevice)} />
          </div>
          <CsvButton download={download} label="failed searches" />
        </div>
      </div>
      <p className="pd-note">
        {scope === 'shop' ? (
          <>
            <Lock size={14} aria-hidden="true" /> Only searches related to your shop: their words find your products, or they were filtered by or are about your categories or
            brands. Who searched is never shown.
          </>
        ) : (
          <>
            <ShieldCheck size={14} aria-hidden="true" /> Every counted search on ShopSphere. Admins only: sellers see just the searches related to their own shop.
          </>
        )}
      </p>

      {section.error && !a ? (
        <div className="dash-card">
          <Retry title="Failed searches" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && a ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!a ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title={scope === 'shop' ? 'Related searches' : 'Total searches'}
                  icon={Search}
                  tone="primary"
                  value={formatCount(a.totals.searches)}
                  delta={compare ? <Delta value={a.totals.searchesChange} unit="%" good="up" label={vs} /> : undefined}
                  hint={<span>one per person, search and filters per day</span>}
                />
                <Kpi
                  title="Failed searches"
                  icon={SearchX}
                  tone="danger"
                  value={formatCount(a.totals.failed)}
                  delta={delta(a.totals.failedChange)}
                  hint={
                    <span>
                      found no products
                      <MetricHelp label="Failed search">
                        A search that, with the filters the shopper used (price, category, brand…), found no product at all. Not clicking a result doesn’t make a search failed.
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Failed search rate"
                  icon={Sigma}
                  tone="warning"
                  value={rateText(a.totals.failedRate)}
                  delta={delta(rateChange, 'pt')}
                  hint={<span>failed ÷ all searches × 100</span>}
                />
                <Kpi
                  title="Different failed searches"
                  icon={Clock}
                  tone="info"
                  value={formatCount(a.totals.uniqueFailedQueries)}
                  delta={delta(a.totals.uniqueFailedQueriesChange)}
                  hint={<span>{a.mostFrequent ? `Most frequent: “${a.mostFrequent.query}” (${formatCount(a.mostFrequent.frequency)})` : 'none in this period'}</span>}
                />
              </>
            )}
          </div>

          {a?.limitedByRetention && (
            <p className="pd-note pd-note--warn" role="note">
              Searches are kept for {a.retentionDays} days, so the start of this period can’t be counted.
            </p>
          )}

          {a && !a.totals.searches ? (
            <div className="dash-card">
              <div className="sa-empty">
                <ShieldCheck size={22} aria-hidden="true" />
                <strong>{filtered ? 'Nothing matches these filters' : scope === 'shop' ? 'No related searches in this period' : 'No searches in this period'}</strong>
                <span>
                  {filtered
                    ? 'Try another category, device or search word.'
                    : 'Searches are counted when shoppers who allowed analytics look for products. Come back once shoppers have searched.'}
                </span>
              </div>
            </div>
          ) : (
            a && (
              <>
                <ChartCard
                  title="Failed searches over time"
                  subtitle={scope === 'shop' ? 'Related searches, and those of them that found nothing.' : 'All counted searches, and those that found nothing.'}
                  busy={section.loading}
                  table={
                    <table className="dash-table">
                      <thead>
                        <tr>
                          <th scope="col">{a.unit === 'month' ? 'Month' : a.unit === 'week' ? 'Week' : 'Day'}</th>
                          <th scope="col">Searches</th>
                          <th scope="col">Failed</th>
                          <th scope="col">Rate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...a.trend].reverse().map((t) => (
                          <tr key={t.start}>
                            <th scope="row">{bucketLabel(t.start, t.end, a.unit)}</th>
                            <td>{formatCount(t.searches)}</td>
                            <td>{formatCount(t.failed)}</td>
                            <td>{rateText(t.searches ? Math.round((t.failed / t.searches) * 1000) / 10 : null)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  }
                >
                  <div className="pd-legend" aria-hidden="true">
                    <span>
                      <i className="aa-key" style={{ background: 'var(--cat-1)' }} /> All searches
                    </span>
                    <span>
                      <i className="aa-key" style={{ background: 'var(--cat-8)' }} /> Failed
                    </span>
                  </div>
                  <TrendLines
                    points={a.trend}
                    series={[
                      { key: 'all', label: 'searches', colour: 'var(--cat-1)', values: a.trend.map((t) => t.searches) },
                      { key: 'failed', label: 'failed', colour: 'var(--cat-8)', values: a.trend.map((t) => t.failed) },
                    ]}
                    unit={a.unit}
                    label="Searches and failed searches"
                    tick={(n) => formatCount(n)}
                    format={(n) => formatCount(n)}
                    integer
                  />
                </ChartCard>

                {a.byCategory.length > 0 && (
                  <section className="dash-card" aria-labelledby={`pd-fs-cats-${scope}`}>
                    <header className="dash-card__head">
                      <div>
                        <h3 id={`pd-fs-cats-${scope}`}>Categories where searches fail</h3>
                        <p>Failed searches of this period by the category they were filtered by or are about: where products may be missing.</p>
                      </div>
                    </header>
                    <div className="aa-panel">
                      <RankBars
                        rows={a.byCategory.map((c) => ({ key: c.category, label: c.category, value: c.failed, note: `${formatCount(c.queries)} ${c.queries === 1 ? 'query' : 'queries'}` }))}
                        format={formatCount}
                        label="Failed searches by category"
                        empty="No failed searches with a category."
                      />
                    </div>
                  </section>
                )}

                <section className={`dash-card ${section.loading ? 'is-busy' : ''}`} aria-labelledby="pd-fs-table">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pd-fs-table">Searches that found nothing</h3>
                      <p>Cleaned and in small letters, so two spellings of one search are one row.</p>
                    </div>
                  </header>
                  {a.rows.length ? (
                    <div className="dash-table-wrap sa-table-wrap">
                      <table className="dash-table pa-table pd-table">
                        <thead>
                          <tr>
                            <th scope="col">Search</th>
                            <th scope="col">Times</th>
                            <th scope="col">
                              Searchers
                              <MetricHelp label="Searchers">Different people (or browsers) who made this search. Who they are is never stored.</MetricHelp>
                            </th>
                            <th scope="col">Last searched</th>
                            <th scope="col">Related category</th>
                            <th scope="col">Trend</th>
                            {compare && (
                              <th scope="col">
                                Growth
                                <MetricHelp label="Growth">Against the same length of time just before. “New” means nobody made this search then.</MetricHelp>
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {a.rows.map((r) => (
                            <tr key={r.query}>
                              <th scope="row" className="pd-query">
                                <strong>“{r.query}”</strong>
                                {r.suggestions.length > 0 && (
                                  <small>
                                    {scope === 'shop' ? 'Your similar products' : 'Similar products'}: {r.suggestions.map((s) => s.title).join(', ')}
                                  </small>
                                )}
                              </th>
                              <td>{formatCount(r.frequency)}</td>
                              <td>{formatCount(r.uniqueSearchers)}</td>
                              <td title={dhakaDateTime(r.lastSearchedAt)}>{timeAgo(r.lastSearchedAt)}</td>
                              <td>{r.category ?? <span className="sa-muted">—</span>}</td>
                              <td className="pd-spark" aria-label={`Trend: ${r.trend.join(', ')}`}>
                                <Sparkline values={r.trend} />
                              </td>
                              {compare && (
                                <td>
                                  <GrowthCell value={r.growth} current={r.frequency} />
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="sa-empty">
                      <ShieldCheck size={22} aria-hidden="true" />
                      <strong>{filtered ? 'No failed searches match these filters' : 'Every search found products'}</strong>
                      <span>{filtered ? 'Try another category, device or word.' : 'Nobody searched without results in this period.'}</span>
                    </div>
                  )}
                  <Pager page={a.page} pages={a.pages} disabled={section.loading} onPage={setPage} />
                </section>

                <DiscoveryInsights insights={a.insights} id={`pd-fs-insights-${scope}`} title="Search insights" />
                {a.rows.length > 0 && (
                  <p className="pd-note">
                    {scope === 'shop'
                      ? 'Products are never made for you from these searches. If you sell what shoppers look for, check that its name, brand, tags and category use the words they type.'
                      : 'Nothing is ever created from these searches. Frequent ones point to products shoppers want but can’t find: missing from the catalogue, or listed under titles, tags or categories that don’t use the words shoppers type.'}
                  </p>
                )}
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
