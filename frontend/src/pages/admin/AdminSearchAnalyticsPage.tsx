import type {
  FailedSearchesResponse,
  FailedSearchKind,
  PopularSearchQueriesResponse,
  SearchAnalyticsOverviewResponse,
  SearchAnalyticsRange,
  SearchAnalyticsTrendsResponse,
  SearchFallbackStatsResponse,
  SearchFeedbackAnalyticsResponse,
  SearchFeedbackRating,
  SearchFeedbackReason,
  SearchTrendPoint,
  SemanticUnavailableReason,
} from '@shopsphere/shared';
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gauge,
  Layers,
  RefreshCw,
  Search,
  SearchX,
  ShieldAlert,
  Smile,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { searchAnalyticsApi, type SearchAnalyticsPeriod } from '../../api/searchAnalyticsApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ChartCard, { Figure } from '../../components/admin/ChartCard.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

// /admin/search-analytics (docs/SEARCH_ANALYTICS.md): how Smart search is used, when it falls back to keywords and
// why, how fast it is, and what shoppers say about their results. Every number comes from the server's stored search
// events and feedback for the chosen period: nothing here is sample data. A rate with nothing to divide by shows "—".

const RANGES: { value: Exclude<SearchAnalyticsRange, 'custom'>; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
];

const REASON_LABELS: Record<SemanticUnavailableReason, string> = {
  disabled: 'Turned off',
  not_configured: 'No OpenAI key',
  not_atlas: 'No Atlas Vector Search',
  index_missing: 'Vector index missing',
  busy: 'Server budget used up',
  circuit_open: 'Circuit breaker open',
  timeout: 'Timed out',
  rate_limited: 'OpenAI rate limit (429)',
  provider_unavailable: 'OpenAI unavailable',
  vector_search_failed: 'Vector search failed',
  embedding_failed: 'Embedding failed',
};

const FEEDBACK_REASON_LABELS: Record<SearchFeedbackReason | 'none', string> = {
  relevant: 'Relevant results',
  found_it: 'Found what they wanted',
  not_relevant: 'Not relevant',
  not_found: 'Couldn’t find it',
  too_many_unrelated: 'Too many unrelated',
  inaccurate: 'Wrong price/brand/category',
  other: 'Other',
  none: 'No reason given',
};

const FAILED_TABS: { value: FailedSearchKind; label: string; icon: typeof SearchX }[] = [
  { value: 'zero_results', label: 'No results', icon: SearchX },
  { value: 'negative_feedback', label: 'Negative feedback', icon: ThumbsDown },
  { value: 'fallback', label: 'Fell back', icon: ShieldAlert },
  { value: 'slow', label: 'Slow', icon: Clock },
];

// Series colours: the validated categorical slots (blue, orange, aqua), defined in styles/search-analytics.css.
const SERIES = { semantic: 'var(--sa-series-1)', fallback: 'var(--sa-series-2)', keyword: 'var(--sa-series-3)' } as const;

const num = (n: number) => n.toLocaleString('en-US');
const pct = (n: number | null) => (n === null ? '—' : `${n}%`);
const msText = (n: number | null) => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${n} ms`);

const todayInDhaka = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

/** A bucket's label: the hour for 24h, the day otherwise (Bangladesh time). */
const bucketLabel = (iso: string, unit: 'hour' | 'day', long = false) => {
  const d = new Date(iso);
  return unit === 'hour'
    ? d.toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', ...(long && { day: 'numeric', month: 'short' }) })
    : d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', ...(long && { year: 'numeric' }) });
};

const dateTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- Small pieces ----------

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="sa-legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className="sa-legend__swatch" style={{ background: i.color }} aria-hidden="true" />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="aia-empty">{children}</p>;
}

function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="sa-pager" aria-label="Pages">
      <button type="button" className="btn btn--ghost btn--sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft size={15} aria-hidden="true" /> Previous
      </button>
      <span>
        Page {page} of {pages} · {num(total)} in all
      </span>
      <button type="button" className="btn btn--ghost btn--sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next <ChevronRight size={15} aria-hidden="true" />
      </button>
    </nav>
  );
}

// ---------- Charts ----------

interface StackSeries {
  key: keyof SearchTrendPoint;
  label: string;
  color: string;
}

/** Stacked bars per hour or day, with a 2px gap between segments, a tooltip per bar and a legend. */
function StackedBars({ points, series, unit, label }: { points: SearchTrendPoint[]; series: StackSeries[]; unit: 'hour' | 'day'; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const totals = points.map((p) => series.reduce((sum, s) => sum + (p[s.key] as number), 0));
  const max = Math.max(1, ...totals);
  if (!totals.some(Boolean)) return <Empty>Nothing in this period yet.</Empty>;
  return (
    <>
      <Legend items={series} />
      <div className="aia-bars sa-bars" role="img" aria-label={label} onMouseLeave={() => setActive(null)}>
        <span className="aia-bars__max">{num(max)}</span>
        <div className="aia-bars__plot">
          {points.map((p, i) => (
            <button
              key={p.at}
              type="button"
              className={`aia-bars__slot${active === i ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              aria-label={`${bucketLabel(p.at, unit, true)}: ${series.map((s) => `${p[s.key] as number} ${s.label}`).join(', ')}`}
            >
              <span className="sa-stack" style={{ height: `${(totals[i] / max) * 100}%` }}>
                {series.map((s) =>
                  (p[s.key] as number) > 0 ? <span key={s.key} className="sa-stack__seg" style={{ flexGrow: p[s.key] as number, background: s.color }} /> : null,
                )}
              </span>
              {active === i && (
                <span className="aia-bars__tip" role="tooltip">
                  <strong>{bucketLabel(p.at, unit, true)}</strong>
                  {series.map((s) => (
                    <span key={s.key}>
                      <i className="sa-tip-dot" style={{ background: s.color }} aria-hidden="true" /> {s.label}: {num(p[s.key] as number)}
                    </span>
                  ))}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="aia-bars__axis">
          <span>{bucketLabel(points[0].at, unit)}</span>
          <span>{bucketLabel(points.at(-1)!.at, unit)}</span>
        </div>
      </div>
    </>
  );
}

/** One line (2px) over time with a crosshair and tooltip. Gaps where there is no value. */
function LineChart({ points, value, format, unit, label, color }: { points: SearchTrendPoint[]; value: (p: SearchTrendPoint) => number | null; format: (n: number) => string; unit: 'hour' | 'day'; label: string; color: string }) {
  const [active, setActive] = useState<number | null>(null);
  const values = points.map(value);
  const known = values.filter((v): v is number => v !== null);
  if (!known.length) return <Empty>Nothing in this period yet.</Empty>;
  const max = Math.max(...known) || 1;
  const W = 600;
  const H = 180;
  const x = (i: number) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W);
  const y = (v: number) => H - (v / max) * (H - 8);
  // Separate runs, so a bucket without searches is a gap, not a fake zero.
  const runs: string[] = [];
  let run = '';
  values.forEach((v, i) => {
    if (v === null) {
      if (run) runs.push(run);
      run = '';
    } else run += `${run ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (run) runs.push(run);
  const a = active !== null ? values[active] : null;

  return (
    <div className="sa-line" role="img" aria-label={label} onMouseLeave={() => setActive(null)}>
      <span className="aia-bars__max">{format(max)}</span>
      <div className="sa-line__plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="sa-line__grid" />
          {runs.map((d) => (
            <path key={d} d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2={H} className="sa-line__cross" vectorEffect="non-scaling-stroke" />}
        </svg>
        {active !== null && a !== null && <span className="sa-line__dot" style={{ left: `${(x(active) / W) * 100}%`, top: `${(y(a) / H) * 100}%`, background: color }} />}
        <div className="sa-line__hits">
          {points.map((p, i) => (
            <button
              key={p.at}
              type="button"
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              aria-label={`${bucketLabel(p.at, unit, true)}: ${values[i] === null ? 'no searches' : format(values[i]!)}`}
            />
          ))}
        </div>
        {active !== null && (
          <span className="aia-bars__tip sa-line__tip" role="tooltip" style={{ left: `${Math.min(85, Math.max(15, (x(active) / W) * 100))}%` }}>
            <strong>{bucketLabel(points[active].at, unit, true)}</strong>
            <span>{a === null ? 'No searches' : format(a)}</span>
            <span>{num(points[active].searches)} searches</span>
          </span>
        )}
      </div>
      <div className="aia-bars__axis">
        <span>{bucketLabel(points[0].at, unit)}</span>
        <span>{bucketLabel(points.at(-1)!.at, unit)}</span>
      </div>
    </div>
  );
}

/** Horizontal bars, each labelled with its name and value (one series: no legend). */
function BarList({ rows, color, label }: { rows: { key: string; label: string; value: number; note?: string }[]; color: string; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="sa-hbars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} title={`${r.label}: ${num(r.value)}${r.note ? ` (${r.note})` : ''}`}>
          <span className="sa-hbars__label">{r.label}</span>
          <span className="sa-hbars__track">
            <span className="sa-hbars__bar" style={{ width: `${(r.value / max) * 100}%`, background: color }} />
          </span>
          <strong className="sa-hbars__value">
            {num(r.value)}
            {r.note && <small> {r.note}</small>}
          </strong>
        </li>
      ))}
    </ul>
  );
}

function TrendTable({ points, unit }: { points: SearchTrendPoint[]; unit: 'hour' | 'day' }) {
  return (
    <table className="aia-table">
      <thead>
        <tr>
          <th scope="col">{unit === 'hour' ? 'Hour' : 'Day'}</th>
          <th scope="col">Searches</th>
          <th scope="col">Semantic</th>
          <th scope="col">Fell back</th>
          <th scope="col">Keyword</th>
          <th scope="col">No results</th>
          <th scope="col">Fallback rate</th>
          <th scope="col">Avg. response</th>
          <th scope="col">Helpful / not</th>
        </tr>
      </thead>
      <tbody>
        {points.map((p) => (
          <tr key={p.at}>
            <td>{bucketLabel(p.at, unit, true)}</td>
            <td>{num(p.searches)}</td>
            <td>{num(p.semantic)}</td>
            <td>{num(p.fallback)}</td>
            <td>{num(p.keywordRequested)}</td>
            <td>{num(p.zeroResults)}</td>
            <td>{pct(p.fallbackRate)}</td>
            <td>{msText(p.avgResponseMs)}</td>
            <td>
              {p.positive} / {p.negative}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- Data loading ----------

/** Loads one section; a failed section shows its own error and retry, the rest of the page still works. */
function useSection<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    load(controller.signal)
      .then((res) => !controller.signal.aborted && setData(res))
      .catch((err) => !controller.signal.aborted && setError(readApiError(err).message))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [...deps, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, loading, error, retry };
}

function SectionError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="hlp-admin-error" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <span>{message}</span>
      <button type="button" className="btn btn--ghost btn--sm" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

// ---------- The page ----------

export default function AdminSearchAnalyticsPage() {
  const [range, setRange] = useState<SearchAnalyticsRange>('7d');
  const [custom, setCustom] = useState(() => {
    const to = todayInDhaka();
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - 13 * 86_400_000).toISOString().slice(0, 10);
    return { from, to };
  });
  const [draft, setDraft] = useState(custom);
  const [refresh, setRefresh] = useState(0);
  const [popularPage, setPopularPage] = useState(1);
  const [failedKind, setFailedKind] = useState<FailedSearchKind>('zero_results');
  const [failedPage, setFailedPage] = useState(1);
  const [feedbackPage, setFeedbackPage] = useState(1);
  const [feedbackRating, setFeedbackRating] = useState<SearchFeedbackRating | undefined>();

  useEffect(() => {
    document.title = 'Search analytics | ShopSphere Admin';
  }, []);

  const period: SearchAnalyticsPeriod = useMemo(() => (range === 'custom' ? { range, ...custom } : { range }), [range, custom]);
  const key = `${range}|${custom.from}|${custom.to}|${refresh}`;

  // A new period: every list starts at its first page.
  useEffect(() => {
    setPopularPage(1);
    setFailedPage(1);
    setFeedbackPage(1);
  }, [range, custom]);

  const overview = useSection<SearchAnalyticsOverviewResponse>((s) => searchAnalyticsApi.overview(period, s), [key]);
  const trends = useSection<SearchAnalyticsTrendsResponse>((s) => searchAnalyticsApi.trends(period, s), [key]);
  const fallback = useSection<SearchFallbackStatsResponse>((s) => searchAnalyticsApi.fallbackStats(period, s), [key]);
  const popular = useSection<PopularSearchQueriesResponse>((s) => searchAnalyticsApi.popularQueries(period, popularPage, s), [key, popularPage]);
  const failed = useSection<FailedSearchesResponse>((s) => searchAnalyticsApi.failedSearches(period, failedKind, failedPage, s), [key, failedKind, failedPage]);
  const feedback = useSection<SearchFeedbackAnalyticsResponse>((s) => searchAnalyticsApi.feedback(period, feedbackPage, feedbackRating, s), [key, feedbackPage, feedbackRating]);

  const today = todayInDhaka();
  const draftValid = Boolean(draft.from && draft.to && draft.from <= draft.to && draft.to <= today);
  const applyCustom = () => {
    if (!draftValid) return;
    setCustom(draft);
    setRange('custom');
  };

  const o = overview.data;
  const busy = overview.loading && !o;
  const points = trends.data?.points ?? [];
  const unit = trends.data?.window.unit ?? (range === '24h' ? 'hour' : 'day');
  const periodText = range === 'custom' ? `${custom.from} to ${custom.to}` : `Last ${RANGES.find((r) => r.value === range)?.label ?? ''}`;

  return (
    <AccountPanel
      title="Search analytics"
      description={
        <>
          How Smart search performs: meaning vs keyword fallback, speed, failed searches and shopper feedback. Shoppers search at <Link to="/shop">the shop</Link> with Smart search on.
        </>
      }
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRefresh((n) => n + 1)} disabled={overview.loading}>
          <RefreshCw size={15} aria-hidden="true" className={overview.loading ? 'sa-spin' : ''} /> Refresh
        </button>
      }
    >
      <div className="aia sa">
        <div className="sa-filters">
          <span className="dash-filter__label">
            <CalendarDays size={16} aria-hidden="true" /> Period
          </span>
          <div className="hlp-tabs" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button key={r.value} type="button" className={range === r.value ? 'is-active' : ''} aria-pressed={range === r.value} onClick={() => setRange(r.value)}>
                {r.label}
              </button>
            ))}
            <button type="button" className={range === 'custom' ? 'is-active' : ''} aria-pressed={range === 'custom'} onClick={() => setRange('custom')}>
              Custom
            </button>
          </div>
          {range === 'custom' && (
            <form
              className="sa-custom"
              onSubmit={(e) => {
                e.preventDefault();
                applyCustom();
              }}
            >
              <label>
                <span>From</span>
                <input type="date" value={draft.from} max={draft.to || today} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
              </label>
              <label>
                <span>To</span>
                <input type="date" value={draft.to} min={draft.from || undefined} max={today} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
              </label>
              <button type="submit" className="btn btn--primary btn--sm" disabled={!draftValid || (draft.from === custom.from && draft.to === custom.to)}>
                Apply
              </button>
            </form>
          )}
        </div>

        {overview.error ? (
          <SectionError message={overview.error} retry={overview.retry} />
        ) : (
          <div className="sa-stats">
            <StatisticsCard title="Total searches" value={o ? num(o.searches.total) : '—'} icon={Search} loading={busy} hint={o ? `${periodText} · first pages only` : undefined} />
            <StatisticsCard title="Semantic searches" value={o ? num(o.searches.semantic) : '—'} icon={Sparkles} tone="info" loading={busy} hint={o ? `${pct(o.rates.semantic)} used meaning` : undefined} />
            <StatisticsCard title="Fallback searches" value={o ? num(o.searches.fallback) : '—'} icon={ShieldAlert} tone="warning" loading={busy} hint={o ? `${num(o.searches.keywordRequested)} keyword on purpose` : undefined} />
            <StatisticsCard title="Fallback rate" value={o ? pct(o.rates.fallback) : '—'} icon={Gauge} tone={o && (o.rates.fallback ?? 0) > 20 ? 'danger' : 'accent'} loading={busy} hint="Fell back ÷ searches" />
            <StatisticsCard title="Zero-result rate" value={o ? pct(o.rates.zeroResults) : '—'} icon={SearchX} tone="danger" loading={busy} hint={o ? `${num(o.searches.zeroResults)} found nothing` : undefined} />
            <StatisticsCard title="Avg. response time" value={o ? msText(o.latency.avgResponseMs) : '—'} icon={Clock} tone="primary" loading={busy} hint={o ? `Keyword part ${msText(o.latency.avgKeywordMs)}` : undefined} />
            <StatisticsCard
              title="Avg. semantic latency"
              value={o ? msText(o.latency.avgSemanticMs) : '—'}
              icon={Zap}
              tone="info"
              loading={busy}
              hint={o ? `Embedding ${msText(o.latency.avgEmbeddingMs)} · vector ${msText(o.latency.avgVectorMs)}` : undefined}
            />
            <StatisticsCard title="Satisfaction" value={o ? pct(o.feedback.satisfaction) : '—'} icon={Smile} tone="success" loading={busy} hint={o ? `Helpful ÷ ${num(o.feedback.total)} answers` : undefined} />
            <StatisticsCard title="Feedback rate" value={o ? pct(o.feedback.responseRate) : '—'} icon={ThumbsUp} tone="accent" loading={busy} hint={o ? `${num(o.feedback.positive)} helpful · ${num(o.feedback.negative)} not` : undefined} />
            <StatisticsCard title="Unique queries" value={o ? num(o.searches.uniqueQueries) : '—'} icon={Layers} tone="primary" loading={busy} hint={o ? `${num(o.searches.uniqueUsers)} signed-in shoppers` : undefined} />
          </div>
        )}

        {trends.error ? (
          <SectionError message={trends.error} retry={trends.retry} />
        ) : (
          <div className="sa-grid">
            <ChartCard
              title="Searches over time"
              subtitle={unit === 'hour' ? 'Per hour, Bangladesh time' : 'Per day, Bangladesh time'}
              busy={trends.loading}
              table={<TrendTable points={points} unit={unit} />}
            >
              {trends.data ? (
                <StackedBars
                  points={points}
                  unit={unit}
                  label="Searches over time by how they were answered"
                  series={[
                    { key: 'semantic', label: 'Semantic', color: SERIES.semantic },
                    { key: 'fallback', label: 'Fell back', color: SERIES.fallback },
                    { key: 'keywordRequested', label: 'Keyword mode', color: SERIES.keyword },
                  ]}
                />
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>

            <ChartCard title="Fallback rate" subtitle="Share of searches that fell back to keywords" busy={trends.loading} figures={o && <Figure label="Period" value={pct(o.rates.fallback)} />} table={<TrendTable points={points} unit={unit} />}>
              {trends.data ? (
                <LineChart points={points} unit={unit} value={(p) => p.fallbackRate} format={(n) => `${Math.round(n * 10) / 10}%`} label="Fallback rate over time" color={SERIES.fallback} />
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>

            <ChartCard title="Response time" subtitle="Average time to answer a search" busy={trends.loading} figures={o && <Figure label="Period" value={msText(o.latency.avgResponseMs)} />} table={<TrendTable points={points} unit={unit} />}>
              {trends.data ? (
                <LineChart points={points} unit={unit} value={(p) => p.avgResponseMs} format={(n) => msText(Math.round(n))} label="Average response time over time" color={SERIES.semantic} />
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>

            <ChartCard title="Feedback over time" subtitle="Answers to “Was this search helpful?”" busy={trends.loading} figures={o && <Figure label="Satisfaction" value={pct(o.feedback.satisfaction)} />} table={<TrendTable points={points} unit={unit} />}>
              {trends.data ? (
                <StackedBars
                  points={points}
                  unit={unit}
                  label="Feedback over time"
                  series={[
                    { key: 'positive', label: 'Helpful', color: SERIES.semantic },
                    { key: 'negative', label: 'Not helpful', color: SERIES.fallback },
                  ]}
                />
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>

            <ChartCard title="How searches were answered" subtitle="Search mode used" busy={overview.loading}>
              {o ? (
                o.searches.total ? (
                  <BarList
                    label="Searches by mode used"
                    color={SERIES.semantic}
                    rows={[
                      { key: 'semantic', label: 'By meaning (semantic / hybrid)', value: o.searches.semantic, note: pct(o.rates.semantic) },
                      { key: 'fallback', label: 'Keyword fallback', value: o.searches.fallback, note: pct(o.rates.fallback) },
                      { key: 'keyword', label: 'Keyword mode on purpose', value: o.searches.keywordRequested },
                      { key: 'other', label: 'Keywords after empty meaning', value: Math.max(0, o.searches.total - o.searches.semantic - o.searches.fallback - o.searches.keywordRequested) },
                    ]}
                  />
                ) : (
                  <Empty>No searches in this period yet.</Empty>
                )
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>

            <ChartCard
              title="Why searches fell back"
              subtitle="Fallback reasons in this period"
              busy={fallback.loading}
              footer={
                fallback.data && (
                  <p className={`sa-circuit is-${fallback.data.circuit.state.toLowerCase()}`}>
                    <ShieldAlert size={15} aria-hidden="true" /> Circuit breaker on this server: <strong>{fallback.data.circuit.state.replace('_', ' ')}</strong>
                    {fallback.data.circuit.state === 'CLOSED'
                      ? ` · ${fallback.data.circuit.consecutiveFailures} failure(s) in a row (opens at ${fallback.data.circuit.threshold})`
                      : fallback.data.circuit.retryAt
                        ? ` · tries again ${dateTime(fallback.data.circuit.retryAt)}`
                        : ' · testing the provider'}
                  </p>
                )
              }
            >
              {fallback.error ? (
                <SectionError message={fallback.error} retry={fallback.retry} />
              ) : fallback.data ? (
                fallback.data.reasons.length ? (
                  <BarList label="Fallbacks by reason" color={SERIES.fallback} rows={fallback.data.reasons.map((r) => ({ key: r.reason, label: REASON_LABELS[r.reason] ?? r.reason, value: r.count, note: `${r.share}%` }))} />
                ) : (
                  <Empty>No fallbacks in this period. Smart search answered every time it was asked.</Empty>
                )
              ) : (
                <div className="sa-skeleton" />
              )}
            </ChartCard>
          </div>
        )}

        <section className="aia-section" aria-labelledby="sa-popular">
          <h3 id="sa-popular">
            <Search size={18} aria-hidden="true" /> Popular queries
          </h3>
          {popular.error ? (
            <SectionError message={popular.error} retry={popular.retry} />
          ) : !popular.data ? (
            <div className="sa-skeleton sa-skeleton--table" />
          ) : popular.data.queries.length === 0 ? (
            <Empty>No queries with text in this period.</Empty>
          ) : (
            <>
              <div className="aia-scroll">
                <table className="aia-table">
                  <thead>
                    <tr>
                      <th scope="col">Query</th>
                      <th scope="col">Searches</th>
                      <th scope="col">Avg. results</th>
                      <th scope="col">Semantic</th>
                      <th scope="col">Fell back</th>
                      <th scope="col">Helpful / not</th>
                      <th scope="col">Last searched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {popular.data.queries.map((q) => (
                      <tr key={q.query}>
                        <th scope="row">{q.query}</th>
                        <td>{num(q.searches)}</td>
                        <td>{q.avgResults}</td>
                        <td>{num(q.semantic)}</td>
                        <td>{num(q.fallback)}</td>
                        <td>
                          {q.positive} / {q.negative}
                        </td>
                        <td>{dateTime(q.lastSearchedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={popular.data.page} pages={popular.data.pages} total={popular.data.total} onPage={setPopularPage} />
            </>
          )}
          {popular.data && popular.data.hiddenSearches > 0 && (
            <p className="aia-note">{num(popular.data.hiddenSearches)} searches in this period aren’t listed: their text wasn’t kept (no analytics consent, or it looked like personal details).</p>
          )}
        </section>

        <section className="aia-section" aria-labelledby="sa-failed">
          <div className="sa-section-head">
            <h3 id="sa-failed">
              <SearchX size={18} aria-hidden="true" /> Failed searches
            </h3>
            <div className="hlp-tabs hlp-tabs--small" role="group" aria-label="Kind of failure">
              {FAILED_TABS.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={failedKind === t.value ? 'is-active' : ''}
                  aria-pressed={failedKind === t.value}
                  onClick={() => {
                    setFailedKind(t.value);
                    setFailedPage(1);
                  }}
                >
                  <t.icon size={14} aria-hidden="true" /> {t.label}
                </button>
              ))}
            </div>
          </div>
          {failed.error ? (
            <SectionError message={failed.error} retry={failed.retry} />
          ) : !failed.data ? (
            <div className="sa-skeleton sa-skeleton--table" />
          ) : failed.data.queries.length === 0 ? (
            <Empty>{failedKind === 'slow' ? `No searches slower than ${msText(failed.data.slowMs)} in this period.` : 'None in this period.'}</Empty>
          ) : (
            <>
              <div className="aia-scroll">
                <table className="aia-table">
                  <thead>
                    <tr>
                      <th scope="col">Query</th>
                      <th scope="col">Searches</th>
                      <th scope="col">No results</th>
                      <th scope="col">Fell back</th>
                      <th scope="col">Slow (≥ {msText(failed.data.slowMs)})</th>
                      <th scope="col">Avg. response</th>
                      <th scope="col">Helpful / not</th>
                      <th scope="col">Last searched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {failed.data.queries.map((q) => (
                      <tr key={q.query}>
                        <th scope="row">{q.query}</th>
                        <td>{num(q.searches)}</td>
                        <td>{num(q.zeroResults)}</td>
                        <td>{num(q.fallback)}</td>
                        <td>{num(q.slow)}</td>
                        <td>{msText(q.avgResponseMs)}</td>
                        <td>
                          {q.positive} / {q.negative}
                        </td>
                        <td>{dateTime(q.lastSearchedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={failed.data.page} pages={failed.data.pages} total={failed.data.total} onPage={setFailedPage} />
            </>
          )}
          {failed.data && failed.data.hiddenSearches > 0 && <p className="aia-note">{num(failed.data.hiddenSearches)} more searches of this kind can’t be listed because their text wasn’t kept.</p>}
        </section>

        <section className="aia-section" aria-labelledby="sa-feedback">
          <div className="sa-section-head">
            <h3 id="sa-feedback">
              <ThumbsUp size={18} aria-hidden="true" /> Shopper feedback
            </h3>
            <div className="hlp-tabs hlp-tabs--small" role="group" aria-label="Rating">
              {([undefined, 'positive', 'negative'] as const).map((r) => (
                <button
                  key={r ?? 'all'}
                  type="button"
                  className={feedbackRating === r ? 'is-active' : ''}
                  aria-pressed={feedbackRating === r}
                  onClick={() => {
                    setFeedbackRating(r);
                    setFeedbackPage(1);
                  }}
                >
                  {r === 'positive' ? 'Helpful' : r === 'negative' ? 'Not helpful' : 'All'}
                </button>
              ))}
            </div>
          </div>
          {feedback.error ? (
            <SectionError message={feedback.error} retry={feedback.retry} />
          ) : !feedback.data ? (
            <div className="sa-skeleton sa-skeleton--table" />
          ) : (
            <div className="sa-feedback">
              <div>
                <div className="sa-feedback__summary">
                  <Figure label="Answers" value={num(feedback.data.summary.total)} />
                  <Figure label="Helpful" value={num(feedback.data.summary.positive)} />
                  <Figure label="Not helpful" value={num(feedback.data.summary.negative)} />
                  <Figure label="Satisfaction" value={pct(feedback.data.summary.satisfaction)} />
                </div>
                {feedback.data.reasons.length ? (
                  <BarList
                    label="Feedback reasons"
                    color={SERIES.keyword}
                    rows={feedback.data.reasons.map((r) => ({ key: `${r.rating}-${r.reason}`, label: `${r.rating === 'positive' ? '👍' : '👎'} ${FEEDBACK_REASON_LABELS[r.reason] ?? r.reason}`, value: r.count }))}
                  />
                ) : (
                  <Empty>No feedback in this period yet.</Empty>
                )}
              </div>
              <div>
                {feedback.data.entries.length === 0 ? (
                  <Empty>No feedback to show.</Empty>
                ) : (
                  <ul className="sa-entries">
                    {feedback.data.entries.map((e) => (
                      <li key={e.id} className={`is-${e.rating}`}>
                        <span className="sa-entries__icon" aria-hidden="true">
                          {e.rating === 'positive' ? <ThumbsUp size={15} /> : <ThumbsDown size={15} />}
                        </span>
                        <div>
                          <p className="sa-entries__query">
                            {e.query ? `“${e.query}”` : <em>Query not kept</em>}
                            <span className="sr-only">{e.rating === 'positive' ? 'Helpful' : 'Not helpful'}</span>
                          </p>
                          <p className="sa-entries__meta">
                            {e.reason ? FEEDBACK_REASON_LABELS[e.reason] : 'No reason'} · {e.resultCount} results · {e.fallbackUsed ? 'keyword fallback' : `${e.searchMode} search`} · {dateTime(e.createdAt)}
                          </p>
                          {e.comment && <blockquote>{e.comment}</blockquote>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <Pager page={feedback.data.page} pages={feedback.data.pages} total={feedback.data.total} onPage={setFeedbackPage} />
              </div>
            </div>
          )}
        </section>
      </div>
    </AccountPanel>
  );
}
