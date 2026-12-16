import { AlertCircle, BarChart3, CheckCircle2, Cookie, Inbox, Megaphone, RefreshCw, Search, SlidersHorizontal, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminConsentApi } from '../../api/consentApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import Pager from '../../components/common/Pager.tsx';
import { CONSENT_VERSION } from '../../config/consent.ts';
import type { AdminConsentQuery, AdminConsentRecord, ConsentStats, ConsentStatus, OptionalConsentCategory } from '../../types/consent.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const STATUSES: ('all' | ConsentStatus)[] = ['all', 'accepted_all', 'rejected_optional', 'customized'];
const STATUS_LABELS: Record<ConsentStatus, string> = {
  accepted_all: 'Accepted all',
  rejected_optional: 'Rejected optional',
  customized: 'Customized',
};
const CATEGORIES: OptionalConsentCategory[] = ['functional', 'analytics', 'marketing'];
const CATEGORY_LABELS: Record<OptionalConsentCategory, string> = { functional: 'Functional', analytics: 'Analytics', marketing: 'Marketing' };
const SORTS = {
  'consentedAt:desc': 'Latest decision first',
  'consentedAt:asc': 'Oldest decision first',
  'createdAt:desc': 'Newest visitors first',
  'createdAt:asc': 'Oldest visitors first',
} as const;
type SortKey = keyof typeof SORTS;
const PAGE_SIZES = [10, 20, 50, 100];
/** The server searches by the start of an id: 4+ characters of 0–9, a–f and dashes. */
const SEARCHABLE = /^[0-9a-f-]{4,36}$/;

interface Page {
  records: AdminConsentRecord[];
  total: number;
  pages: number;
}

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const percent = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}% of visitors` : 'No decisions yet');

// /admin/consent: how visitors answered the cookie banner (docs/COOKIE_CONSENT.md). The records are anonymous:
// a shortened random id, the choices, the policy version and when. Filters live in the URL.
export default function AdminConsentPage() {
  const [params, setParams] = useSearchParams();
  const status = pick(params.get('status'), STATUSES, 'all');
  const version = (params.get('version') ?? '').slice(0, 20);
  const category = params.get('category') ?? ''; // "granted:analytics" | "denied:marketing" | ""
  const [want, cat] = category.split(':') as ['granted' | 'denied' | '', OptionalConsentCategory | undefined];
  const categoryOk = (want === 'granted' || want === 'denied') && !!cat && CATEGORIES.includes(cat);
  const sort = pick(params.get('sort'), Object.keys(SORTS) as SortKey[], 'consentedAt:desc');
  const limit = PAGE_SIZES.includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 20;
  const query = (params.get('search') ?? '').trim().toLowerCase().slice(0, 36);
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [stats, setStats] = useState<ConsentStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const request = useRef(0);

  const change = useCallback(
    (next: Record<string, string | number | null>) => {
      setParams(
        (old) => {
          const p = new URLSearchParams(old);
          for (const [k, v] of Object.entries(next)) {
            const isDefault = v === null || v === '' || v === 'all' || (k === 'page' && v === 1) || (k === 'limit' && v === 20) || (k === 'sort' && v === 'consentedAt:desc');
            if (isDefault) p.delete(k);
            else p.set(k, String(v));
          }
          if (!('page' in next)) p.delete('page');
          return p;
        },
        { replace: !('page' in next) },
      );
    },
    [setParams],
  );

  const searchValid = !query || SEARCHABLE.test(query);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    const [sortBy, sortOrder] = sort.split(':') as [AdminConsentQuery['sortBy'], AdminConsentQuery['sortOrder']];
    try {
      const [list, numbers] = await Promise.all([
        adminConsentApi.list({
          status,
          version: version || undefined,
          ...(categoryOk && { [want]: cat }),
          search: searchValid ? query || undefined : undefined,
          sortBy,
          sortOrder,
          page,
          limit,
        }),
        adminConsentApi.stats(),
      ]);
      if (mine !== request.current) return;
      setData({ records: list.records, total: list.total, pages: list.pages });
      setStats(numbers.stats);
      if (page > 1 && page > list.pages) change({ page: Math.max(1, list.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, version, categoryOk, want, cat, searchValid, query, sort, page, limit, change]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const typed = search.trim().toLowerCase();
    if (typed === query) return;
    const timer = window.setTimeout(() => change({ search: typed }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, change]);

  const counts: Record<'all' | ConsentStatus, number | undefined> = {
    all: stats?.total,
    accepted_all: stats?.acceptedAll,
    rejected_optional: stats?.rejectedOptional,
    customized: stats?.customized,
  };
  const filtered = status !== 'all' || Boolean(version) || categoryOk || Boolean(query);
  const total = stats?.total ?? 0;
  const versions = stats?.byVersion ?? [];
  const clearAll = () => {
    setSearch('');
    change({ status: 'all', version: '', category: '', search: '' });
  };

  return (
    <AccountPanel
      title="Cookie consent"
      description="How visitors answered the cookie banner. Records are anonymous: a shortened random id, the choices, the policy version and when. No names, emails or IP addresses."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="cns-page"
    >
      <div className="dash-stats cns-stats">
        <StatisticsCard title="Total decisions" value={total} icon={Cookie} tone="primary" hint={`Current policy: ${CONSENT_VERSION}`} loading={!stats} />
        <StatisticsCard title="Accepted all" value={stats?.acceptedAll ?? 0} icon={CheckCircle2} tone="success" hint={percent(stats?.acceptedAll ?? 0, total)} loading={!stats} />
        <StatisticsCard title="Rejected optional" value={stats?.rejectedOptional ?? 0} icon={XCircle} tone="accent" hint={percent(stats?.rejectedOptional ?? 0, total)} loading={!stats} />
        <StatisticsCard title="Customized" value={stats?.customized ?? 0} icon={SlidersHorizontal} tone="info" hint={percent(stats?.customized ?? 0, total)} loading={!stats} />
        <StatisticsCard
          title="Analytics enabled"
          value={stats?.analyticsEnabled ?? 0}
          icon={BarChart3}
          tone="info"
          hint={`${percent(stats?.analyticsEnabled ?? 0, total)} · functional ${stats?.functionalEnabled ?? 0}`}
          loading={!stats}
        />
        <StatisticsCard title="Marketing enabled" value={stats?.marketingEnabled ?? 0} icon={Megaphone} tone="accent" hint={percent(stats?.marketingEnabled ?? 0, total)} loading={!stats} />
      </div>

      <div className="eml-toolbar cns-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by decision">
          {STATUSES.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'is-active' : ''} onClick={() => change({ status: s })}>
              {s === 'all' ? 'All' : STATUS_LABELS[s]}
              <span>{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="eml-toolbar__row">
          <form className="seller-search eml-search" role="search" onSubmit={(e) => (e.preventDefault(), change({ search: search.trim().toLowerCase() }))}>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Consent id, e.g. 3f2a9c1b"
              aria-label="Search by the start of a consent id"
              aria-invalid={!searchValid}
              aria-describedby={!searchValid ? 'cns-search-hint' : undefined}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={36}
              spellCheck={false}
            />
            {search && (
              <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => (setSearch(''), change({ search: '' }))}>
                <X size={15} />
              </button>
            )}
          </form>
          <label className="eml-type">
            <span className="sr-only">Policy version</span>
            <select value={version} onChange={(e) => change({ version: e.target.value })}>
              <option value="">All versions</option>
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                  {v.version === CONSENT_VERSION ? ' (current)' : ''} · {v.count}
                </option>
              ))}
              {version && !versions.some((v) => v.version === version) && <option value={version}>{version}</option>}
            </select>
          </label>
          <label className="eml-type">
            <span className="sr-only">Category</span>
            <select value={categoryOk ? category : ''} onChange={(e) => change({ category: e.target.value })}>
              <option value="">Any category</option>
              {CATEGORIES.map((c) => (
                <optgroup key={c} label={CATEGORY_LABELS[c]}>
                  <option value={`granted:${c}`}>{CATEGORY_LABELS[c]} on</option>
                  <option value={`denied:${c}`}>{CATEGORY_LABELS[c]} off</option>
                </optgroup>
              ))}
            </select>
          </label>
          <label className="eml-type">
            <span className="sr-only">Sort</span>
            <select value={sort} onChange={(e) => change({ sort: e.target.value })}>
              {(Object.keys(SORTS) as SortKey[]).map((k) => (
                <option key={k} value={k}>
                  {SORTS[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!searchValid && (
          <p id="cns-search-hint" className="cns-hint" role="status">
            Type at least 4 characters of a consent id (0–9, a–f). Showing all records until then.
          </p>
        )}
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the consent records"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading consent records">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.records.length === 0 ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title={filtered ? 'No matching records' : 'No decisions yet'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={clearAll}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered ? 'Try another decision, version, category or id.' : 'Each visitor’s answer to the cookie banner appears here as soon as they make it.'}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <div className="cns-count">
            <p aria-live="polite">
              {data.total} {data.total === 1 ? 'record' : 'records'}
            </p>
            <label>
              Show
              <select value={limit} onChange={(e) => change({ limit: Number(e.target.value) })}>
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              per page
            </label>
          </div>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table cns-table">
              <thead>
                <tr>
                  <th scope="col">Consent id</th>
                  <th scope="col">Choices</th>
                  <th scope="col">Decision</th>
                  <th scope="col">Version</th>
                  <th scope="col">Decided</th>
                  <th scope="col">First seen</th>
                </tr>
              </thead>
              <tbody>
                {data.records.map((r) => (
                  <tr key={`${r.idPrefix}-${r.createdAt}`}>
                    <td data-label="Consent id">
                      <code className="cns-id" title="Only the start of the id is shown">
                        {r.idPrefix}…
                      </code>
                    </td>
                    <td data-label="Choices">
                      <ul className="cns-chips" aria-label="Choices">
                        {CATEGORIES.map((c) => (
                          <li key={c} className={r[c] ? 'is-on' : 'is-off'}>
                            {r[c] ? <CheckCircle2 size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />}
                            {CATEGORY_LABELS[c]}
                            <span className="sr-only">{r[c] ? ' on' : ' off'}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td data-label="Decision">
                      <span className={`cns-badge cns-badge--${r.status}`}>{STATUS_LABELS[r.status]}</span>
                      {r.changes > 0 && <small className="cns-changes">Changed {r.changes}×</small>}
                    </td>
                    <td data-label="Version">
                      <span className={r.version === CONSENT_VERSION ? 'cns-version is-current' : 'cns-version'}>{r.version}</span>
                    </td>
                    <td data-label="Decided">
                      <time dateTime={r.consentedAt} title={formatDateTime(r.consentedAt)}>
                        {relativeTime(r.consentedAt)}
                      </time>
                    </td>
                    <td data-label="First seen">
                      <time dateTime={r.createdAt} title={formatDateTime(r.createdAt)}>
                        {formatDateTime(r.createdAt)}
                      </time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={(p) => change({ page: p })} />
        </>
      )}
    </AccountPanel>
  );
}
