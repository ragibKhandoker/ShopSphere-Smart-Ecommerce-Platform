import type {
  ModerationCategory,
  ModerationJobSort,
  ModerationJobStatus,
  ModerationJobsResponse,
  ModerationQueueStats,
  ModerationRiskLevel,
  ModerationStatus,
} from '@shopsphere/shared';
import { Activity, AlertCircle, Bot, Eye, Search, ServerCrash, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { moderationJobsApi } from '../../api/moderationApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import Pager from '../../components/common/Pager.tsx';
import { CATEGORY_LABELS, CategoryChips, ModerationStatusBadge, STATUS_LABELS } from '../../components/moderation/moderationUi.tsx';
import ModerationJobDetail from '../../components/moderationCenter/ModerationJobDetail.tsx';
import { AI_STATE_LABELS, JOB_STATUS_LABELS, JOB_TYPE_LABELS, JobStatusBadge, RISK_LABELS, RiskBadge, ago, duration, usd, when } from '../../components/moderationCenter/moderationCenterUi.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

// /admin/moderation-center (docs/AI_MODERATION_QUEUE.md): the AI Product Moderation Center. Every check of a seller's
// listing is a job in the queue (worked by `npm run worker:moderation` or the API server): its status, the unified
// risk score, the AI review's findings, and the actions (retry, cancel, re-analyze, review). ?job=<jobId> opens a job
// straight away (from an admin alert); ?product=<id> lists that listing's checks.

const JOB_STATUSES: ModerationJobStatus[] = ['QUEUED', 'PROCESSING', 'RETRYING', 'COMPLETED', 'FAILED', 'CANCELLED'];
const LEVELS: ModerationRiskLevel[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const MOD_STATUSES: ModerationStatus[] = ['checking', 'pending_review', 'flagged', 'approved', 'changes_requested', 'rejected', 'suspended'];
const CATEGORIES = Object.keys(CATEGORY_LABELS) as ModerationCategory[];
const SORTS: { value: ModerationJobSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'risk', label: 'Highest risk' },
  { value: 'critical', label: 'Critical first' },
  { value: 'oldest', label: 'Oldest pending' },
  { value: 'failed', label: 'Failed jobs first' },
];

export default function AdminModerationCenterPage() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<ModerationJobStatus | ''>('');
  const [riskLevel, setRiskLevel] = useState<ModerationRiskLevel | ''>('');
  const [moderationStatus, setModerationStatus] = useState<ModerationStatus | ''>('');
  const [category, setCategory] = useState<ModerationCategory | ''>('');
  const [productCategory, setProductCategory] = useState('');
  const [sellerInput, setSellerInput] = useState('');
  const [seller, setSeller] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<ModerationJobSort>('newest');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ModerationJobsResponse | null>(null);
  const [stats, setStats] = useState<ModerationQueueStats | null>(null);
  const [error, setError] = useState('');
  const [statsError, setStatsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const open = params.get('job');
  const setOpen = (jobId: string | null) => setParams(jobId ? { job: jobId } : params.get('product') ? { product: params.get('product') ?? '' } : {}, { replace: !jobId });

  useEffect(() => {
    document.title = 'AI moderation center | ShopSphere Admin';
  }, []);

  // ?product=<id> (an admin alert): only that listing's checks.
  const rawProduct = params.get('product');
  const product = rawProduct && /^[a-f0-9]{24}$/i.test(rawProduct) ? rawProduct : '';
  const clearProduct = () => {
    setParams({}, { replace: true });
    setPage(1);
  };

  useEffect(() => {
    if (open) return;
    const controller = new AbortController();
    setStatsError(false);
    moderationJobsApi
      .stats(controller.signal)
      .then((res) => setStats(res.stats))
      .catch(() => !controller.signal.aborted && setStatsError(true));
    return () => controller.abort();
  }, [version, open]);

  useEffect(() => {
    if (open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    moderationJobsApi
      .jobs(
        {
          status: status || undefined,
          riskLevel: riskLevel || undefined,
          moderationStatus: moderationStatus || undefined,
          category: category || undefined,
          product: product || undefined,
          productCategory: productCategory.trim() || undefined,
          seller: seller || undefined,
          search: search || undefined,
          from: from || undefined,
          to: to || undefined,
          sort,
          page,
          limit: 20,
        },
        controller.signal,
      )
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, riskLevel, moderationStatus, category, productCategory, seller, search, from, to, sort, page, version, open, product]);

  // Jobs in progress: the table follows them.
  const live = Boolean(data?.jobs.some((j) => j.status === 'QUEUED' || j.status === 'PROCESSING' || j.status === 'RETRYING'));
  useEffect(() => {
    if (!live || open) return;
    const timer = setInterval(() => setVersion((n) => n + 1), 10_000);
    return () => clearInterval(timer);
  }, [live, open]);

  const changed = useCallback(() => setVersion((n) => n + 1), []);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const clearAll = () =>
    reset(() => {
      if (product) setParams({}, { replace: true });
      setStatus('');
      setRiskLevel('');
      setModerationStatus('');
      setCategory('');
      setProductCategory('');
      setSeller('');
      setSellerInput('');
      setSearch('');
      setSearchInput('');
      setFrom('');
      setTo('');
    });
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    reset(() => {
      setSearch(searchInput.trim());
      setSeller(sellerInput.trim());
    });
  };
  const filtered = Boolean(product || status || riskLevel || moderationStatus || category || productCategory || seller || search || from || to);
  const s = stats;
  const aliveWorkers = s?.workers.filter((w) => w.alive) ?? [];

  const cards: { label: string; value: number | undefined; tone: string; filter: (() => void) | null }[] = [
    { label: 'Total jobs', value: s?.jobs.total, tone: '', filter: clearAll },
    { label: 'Queued', value: s ? s.jobs.QUEUED + s.jobs.RETRYING : undefined, tone: '', filter: () => reset(() => setStatus('QUEUED')) },
    { label: 'Processing', value: s?.jobs.PROCESSING, tone: '', filter: () => reset(() => setStatus('PROCESSING')) },
    { label: 'Completed', value: s?.jobs.COMPLETED, tone: 'good', filter: () => reset(() => setStatus('COMPLETED')) },
    { label: 'Failed', value: s?.jobs.FAILED, tone: s?.jobs.FAILED ? 'critical' : '', filter: () => reset(() => { setStatus('FAILED'); setSort('failed'); }) },
    { label: 'Pending reviews', value: s?.listings.pendingReview, tone: s?.listings.pendingReview ? 'warn' : '', filter: () => reset(() => setModerationStatus('pending_review')) },
    { label: 'High risk', value: s?.listings.highRisk, tone: s?.listings.highRisk ? 'serious' : '', filter: () => reset(() => setRiskLevel('HIGH')) },
    { label: 'Critical risk', value: s?.listings.critical, tone: s?.listings.critical ? 'critical' : '', filter: () => reset(() => { setRiskLevel('CRITICAL'); setSort('critical'); }) },
    { label: 'Auto-approved', value: s?.listings.autoApproved, tone: 'good', filter: () => reset(() => setModerationStatus('approved')) },
    { label: 'Rejected', value: s?.listings.rejected, tone: '', filter: () => reset(() => setModerationStatus('rejected')) },
  ];

  return (
    <AccountPanel
      title="AI Product Moderation Center"
      description="Every check of a seller’s listing runs as a job in the background: rules, the AI product review, copied photos and odd prices, combined into one risk score. High and critical listings always wait for you; the AI only advises."
    >
      <div className="aia sa mod pa mc">
        {open ? (
          <ModerationJobDetail key={open} jobId={open} onBack={() => setOpen(null)} onOpenJob={setOpen} onChanged={changed} />
        ) : (
          <>
            <div className="pa-stats" aria-label="Summary">
              {cards.map((c) =>
                c.filter ? (
                  <button key={c.label} type="button" className={`pa-stat cod-stat ${c.tone ? `is-${c.tone}` : ''}`} onClick={c.filter} title={`Show: ${c.label.toLowerCase()}`}>
                    <span>{c.label}</span>
                    <strong>{c.value === undefined ? '—' : c.value.toLocaleString()}</strong>
                  </button>
                ) : (
                  <div key={c.label} className={`pa-stat ${c.tone ? `is-${c.tone}` : ''}`}>
                    <span>{c.label}</span>
                    <strong>{c.value === undefined ? '—' : c.value.toLocaleString()}</strong>
                  </div>
                ),
              )}
            </div>

            {statsError ? (
              <p className="mod-note">
                <AlertCircle size={14} aria-hidden="true" /> The queue statistics couldn’t be loaded.
              </p>
            ) : (
              s && (
                <div className="mc-health" aria-label="Queue health">
                  <div className={`mc-health__item ${aliveWorkers.length ? 'is-ok' : 'is-bad'}`}>
                    {aliveWorkers.length ? <Activity size={16} aria-hidden="true" /> : <ServerCrash size={16} aria-hidden="true" />}
                    <div>
                      <strong>{aliveWorkers.length ? `${aliveWorkers.length} worker${aliveWorkers.length === 1 ? '' : 's'} running` : 'No worker running'}</strong>
                      <small>
                        {aliveWorkers.length
                          ? aliveWorkers.map((w) => `${w.host} (pid ${w.pid}) · beat ${ago(w.beatAt)} · ${w.processed} done, ${w.failed} failed`).join(' · ')
                          : 'Queued checks wait. Start one with npm run worker:moderation, or let the API server run it.'}
                      </small>
                    </div>
                  </div>
                  <div className="mc-health__item">
                    <Activity size={16} aria-hidden="true" />
                    <div>
                      <strong>
                        {s.processedLastHour} checked in the last hour · avg {duration(s.avgProcessingMs)}
                      </strong>
                      <small>
                        Oldest waiting: {s.oldestQueuedAt ? ago(s.oldestQueuedAt) : 'nothing waiting'} · {s.failedLastDay} failed in 24 h
                      </small>
                    </div>
                  </div>
                  <div className={`mc-health__item ${s.ai.enabled ? '' : 'is-off'}`}>
                    <Bot size={16} aria-hidden="true" />
                    <div>
                      <strong>{s.ai.enabled ? `AI review: ${s.ai.model}` : 'AI review off'}</strong>
                      <small>
                        {s.ai.enabled
                          ? `${s.ai.days} days: ${s.ai.calls.toLocaleString()} calls · ${s.ai.cachedCalls.toLocaleString()} reused · ${s.ai.failures} failed · ${(s.ai.inputTokens + s.ai.outputTokens).toLocaleString()} tokens · ≈ ${usd(s.ai.costUsd)}`
                          : 'Set MODERATION_AI_PROVIDER=anthropic (and ANTHROPIC_API_KEY) to have Claude review listings.'}
                      </small>
                    </div>
                  </div>
                  <div className="mc-health__item">
                    <ShieldAlert size={16} aria-hidden="true" />
                    <div>
                      <strong>Risk levels</strong>
                      <small>
                        Low &lt; {s.thresholds.medium} ≤ Medium &lt; {s.thresholds.high} ≤ High &lt; {s.thresholds.critical} ≤ Critical · {s.listings.suspended} suspended
                      </small>
                    </div>
                  </div>
                </div>
              )
            )}

            {product && (
              <p className="mc-chip-row">
                <span className="mc-chip">
                  One listing’s checks
                  <button type="button" aria-label="Show all listings" onClick={clearProduct}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </span>
              </p>
            )}

            <div className="pa-filters" role="group" aria-label="Filters">
              <label>
                <span>Job status</span>
                <select value={status} onChange={(e) => reset(() => setStatus(e.target.value as ModerationJobStatus | ''))}>
                  <option value="">Any</option>
                  {JOB_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {JOB_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Risk</span>
                <select value={riskLevel} onChange={(e) => reset(() => setRiskLevel(e.target.value as ModerationRiskLevel | ''))}>
                  <option value="">Any</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {RISK_LABELS[l]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Listing status</span>
                <select value={moderationStatus} onChange={(e) => reset(() => setModerationStatus(e.target.value as ModerationStatus | ''))}>
                  <option value="">Any</option>
                  {MOD_STATUSES.map((m) => (
                    <option key={m} value={m}>
                      {STATUS_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Detected</span>
                <select value={category} onChange={(e) => reset(() => setCategory(e.target.value as ModerationCategory | ''))}>
                  <option value="">Anything</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Shop category</span>
                <input type="text" value={productCategory} maxLength={100} placeholder="e.g. Electronics" onChange={(e) => reset(() => setProductCategory(e.target.value))} />
              </label>
              <label>
                <span>From</span>
                <input type="date" value={from} max={to || undefined} onChange={(e) => reset(() => setFrom(e.target.value))} />
              </label>
              <label>
                <span>To</span>
                <input type="date" value={to} min={from || undefined} onChange={(e) => reset(() => setTo(e.target.value))} />
              </label>
              <label>
                <span>Sort by</span>
                <select value={sort} onChange={(e) => reset(() => setSort(e.target.value as ModerationJobSort))}>
                  {SORTS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <form className="seller-search pa-seller mc-search" role="search" onSubmit={onSearch}>
                <Search size={16} aria-hidden="true" />
                <input type="search" placeholder="Product title" aria-label="Search by product title" value={searchInput} maxLength={80} onChange={(e) => setSearchInput(e.target.value)} />
                <input type="search" placeholder="Seller or shop" aria-label="Search by seller" value={sellerInput} maxLength={80} onChange={(e) => setSellerInput(e.target.value)} />
                <button type="submit" className="btn btn--ghost btn--sm">
                  Search
                </button>
                {(search || seller) && (
                  <button
                    type="button"
                    className="seller-search__clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchInput('');
                      setSellerInput('');
                      reset(() => {
                        setSearch('');
                        setSeller('');
                      });
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </form>
              {filtered && (
                <button type="button" className="btn btn--ghost btn--sm mc-clear" onClick={clearAll}>
                  Clear filters
                </button>
              )}
            </div>

            {error ? (
              <div className="hlp-admin-error" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <span>{error}</span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={changed}>
                  Try again
                </button>
              </div>
            ) : !data ? (
              <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
            ) : data.jobs.length === 0 ? (
              <div className="mod-empty">
                <ShieldAlert size={28} aria-hidden="true" />
                <strong>{filtered ? 'No jobs match' : 'No moderation jobs yet'}</strong>
                <p>{filtered ? 'Try other filters.' : 'A job is queued each time a seller creates or edits a listing; it appears here.'}</p>
              </div>
            ) : (
              <>
                <div className={`aia-scroll ${loading ? 'is-loading' : ''}`}>
                  <table className="aia-table mod-table mc-table">
                    <thead>
                      <tr>
                        <th scope="col">Listing</th>
                        <th scope="col">Seller</th>
                        <th scope="col">Job</th>
                        <th scope="col">Risk</th>
                        <th scope="col">Found</th>
                        <th scope="col">Listing status</th>
                        <th scope="col">AI</th>
                        <th scope="col">Queued</th>
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.jobs.map((j) => (
                        <tr key={j.jobId} className={j.riskLevel === 'CRITICAL' ? 'is-critical' : undefined}>
                          <th scope="row">
                            <span className="mc-listing">
                              {j.product?.image ? <img src={j.product.image} alt="" width={36} height={36} loading="lazy" /> : <span className="mod-listing__noimg" aria-hidden="true" />}
                              <span>
                                <strong>{j.product?.title ?? 'Deleted product'}</strong>
                                <small>
                                  {JOB_TYPE_LABELS[j.moderationType]} · {j.product?.category || '—'}
                                </small>
                              </span>
                            </span>
                          </th>
                          <td>{j.seller ? j.seller.shopName || j.seller.name : '—'}</td>
                          <td>
                            <JobStatusBadge status={j.status} />
                            <small className="mod-sub">
                              {j.attemptsMade}/{j.maximumAttempts} tries{j.priority !== 'normal' ? ` · ${j.priority}` : ''}
                            </small>
                          </td>
                          <td>
                            <RiskBadge level={j.riskLevel} score={j.riskScore} />
                          </td>
                          <td>
                            <CategoryChips categories={j.categories} />
                          </td>
                          <td>{j.moderationStatus ? <ModerationStatusBadge status={j.moderationStatus} /> : '—'}</td>
                          <td className="mod-nowrap">{j.aiState ? AI_STATE_LABELS[j.aiState] : '—'}</td>
                          <td className="mod-nowrap" title={when(j.queuedAt)}>
                            {ago(j.queuedAt)}
                          </td>
                          <td>
                            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(j.jobId)}>
                              <Eye size={14} aria-hidden="true" /> Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.pages > 1 && <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />}
              </>
            )}
          </>
        )}
      </div>
    </AccountPanel>
  );
}
