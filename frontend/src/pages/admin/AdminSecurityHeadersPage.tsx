import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Eye,
  FileSearch,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldHalf,
  ShieldOff,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { securityApi } from '../../api/securityApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import Pager from '../../components/common/Pager.tsx';
import type { CspDisposition, CspReportListResponse } from '../../types/security.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { checkHeaders, type CheckLevel, type HeaderReport } from '../../utils/securityHeaders.ts';

type Data = Omit<CspReportListResponse, 'success'>;
const DIRECTIVE_RE = /^[a-z-]{3,40}$/;

const LEVEL_ICON = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle, info: Info } as const;
const LEVEL_LABEL: Record<CheckLevel, string> = { pass: 'OK', warn: 'Check', fail: 'Missing', info: 'Note' };

const MODE_TEXT = {
  enforced: {
    icon: ShieldCheck,
    title: 'Strict policy enforced',
    text: 'Browsers block anything the Content-Security-Policy doesn’t allow and report it below.',
  },
  'report-only': {
    icon: ShieldHalf,
    title: 'Report-Only roll-out',
    text: 'The strict policy is only reported: browsers send what it would block, and the earlier policy stays enforced. Once no unexpected reports arrive, set CSP_REPORT_ONLY=false and deploy (docs/SECURITY_HEADERS.md).',
  },
  none: {
    icon: ShieldOff,
    title: 'No Content-Security-Policy on this page',
    text: 'Expected on the development server (npm run dev), whose hot reload needs inline scripts. Test the real headers with npm run build and npm run preview, or on the deployed site.',
  },
} as const;

// /admin/security: the security headers the shop's pages are served with (checked live), the API's own
// settings, and the Content-Security-Policy violations browsers have reported. Read only: the headers are set
// by deployment configuration, never from here.
export default function AdminSecurityHeadersPage() {
  const [params, setParams] = useSearchParams();
  const query = (params.get('search') ?? '').slice(0, 80);
  const directive = DIRECTIVE_RE.test(params.get('directive') ?? '') ? (params.get('directive') as string) : '';
  const disposition: 'all' | CspDisposition = params.get('mode') === 'enforce' ? 'enforce' : params.get('mode') === 'report' ? 'report' : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const [headers, setHeaders] = useState<HeaderReport | null>(null);
  const [headerError, setHeaderError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const request = useRef(0);

  const change = useCallback(
    (next: Record<string, string | number>) => {
      setParams(
        (old) => {
          const p = new URLSearchParams(old);
          for (const [k, v] of Object.entries(next)) {
            if (v === '' || v === 'all' || (k === 'page' && v === 1)) p.delete(k);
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

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const res = await securityApi.cspReports({ search: query, directive: directive || undefined, disposition, page, limit: 20 });
      if (mine !== request.current) return;
      setData(res);
      if (page > 1 && page > res.pages) change({ page: Math.max(1, res.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [query, directive, disposition, page, change]);

  // The page's own headers: its address again, same origin, so every header can be read.
  const checkPage = useCallback(async () => {
    setHeaderError('');
    try {
      const res = await fetch(`${window.location.origin}/`, { method: 'HEAD', cache: 'no-store', credentials: 'omit' });
      setHeaders(checkHeaders(res.headers, window.location.protocol === 'https:'));
    } catch {
      setHeaders(null);
      setHeaderError('Couldn’t load this site’s headers. Check your connection and try again.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    checkPage();
  }, [checkPage]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => change({ search: search.trim() }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, change]);

  const refresh = () => {
    load();
    checkPage();
  };

  const filtered = Boolean(query || directive || disposition !== 'all');
  const clearFilters = () => {
    setSearch('');
    change({ search: '', directive: '', mode: '' });
  };
  const stats = data?.stats;
  const mode = headers ? MODE_TEXT[headers.mode] : null;

  return (
    <AccountPanel
      title="Security headers & CSP"
      description="The Content-Security-Policy and security headers this site is served with, and what browsers report the policy blocked. Set by deployment configuration: nothing here changes them."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="sec-page"
    >
      <section className="sec-card" aria-labelledby="sec-page-title">
        <div className="sec-card__head">
          <h3 id="sec-page-title">This site’s headers</h3>
          <span className="sec-card__origin">{window.location.origin}</span>
        </div>
        {headerError ? (
          <p className="eml-note" role="alert">
            <AlertCircle size={16} aria-hidden="true" /> {headerError}
          </p>
        ) : !headers || !mode ? (
          <div className="acc-skeleton-lines" aria-busy="true" aria-label="Checking headers">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : (
          <>
            <div className={`sec-mode sec-mode--${headers.mode}`}>
              <mode.icon size={22} aria-hidden="true" />
              <div>
                <strong>{mode.title}</strong>
                <p>{mode.text}</p>
              </div>
            </div>
            <ul className="sec-checks">
              {headers.checks.map((c) => {
                const Icon = LEVEL_ICON[c.level];
                const open = selected === c.name;
                return (
                  <li key={c.name} className={`sec-check sec-check--${c.level}`}>
                    <span className={`sec-pill sec-pill--${c.level}`}>
                      <Icon size={13} aria-hidden="true" /> {LEVEL_LABEL[c.level]}
                    </span>
                    <div className="sec-check__body">
                      <strong>{c.name}</strong>
                      <p>{c.note}</p>
                      {c.value && (
                        <>
                          <code className={open ? 'is-open' : undefined}>{c.value}</code>
                          {c.value.length > 90 && (
                            <button type="button" className="sec-link" aria-expanded={open} onClick={() => setSelected(open ? null : c.name)}>
                              {open ? 'Show less' : 'Show the whole value'}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {data && (
        <section className="sec-card" aria-labelledby="sec-api-title">
          <div className="sec-card__head">
            <h3 id="sec-api-title">API settings</h3>
          </div>
          <dl className="sec-config">
            <div>
              <dt>API policy</dt>
              <dd>
                <code>default-src 'none'; frame-ancestors 'none'</code> — always enforced: the API serves JSON and photos, never pages.
              </dd>
            </div>
            <div>
              <dt>Report endpoint</dt>
              <dd>{data.config.reportUri ? <code>{data.config.reportUri}</code> : 'Off (CSP_REPORT_URI=off)'}</dd>
            </div>
            <div>
              <dt>HSTS</dt>
              <dd>{data.config.hsts.enabled ? <code>{data.config.hsts.header}</code> : 'Off outside production (sent over HTTPS only)'}</dd>
            </div>
            <div>
              <dt>Reports kept</dt>
              <dd>
                Up to {data.config.maxDistinct.toLocaleString()} different violations, each for {data.config.retentionDays} days after it was last seen. No query strings, code or
                personal data.
              </dd>
            </div>
          </dl>
        </section>
      )}

      {!(error && !data) && (
        <div className="dash-stats sec-stats">
          <StatisticsCard title="Violations" value={stats?.distinct ?? 0} icon={FileSearch} tone="primary" hint="Different kinds reported" loading={!stats} />
          <StatisticsCard title="Reports received" value={stats?.occurrences ?? 0} icon={Eye} tone="info" hint="Repeats counted, not stored" loading={!stats} />
          <StatisticsCard title="Blocked" value={stats?.enforced ?? 0} icon={Ban} tone="accent" hint="By the enforced policy" loading={!stats} />
          <StatisticsCard title="Seen in 24 hours" value={stats?.last24h ?? 0} icon={Clock} tone="success" hint={`${stats?.reportOnly ?? 0} report-only in total`} loading={!stats} />
        </div>
      )}

      <div className="admin-filters sec-views" role="tablist" aria-label="Which reports">
        {(
          [
            ['all', 'All reports'],
            ['enforce', 'Blocked'],
            ['report', 'Report-only'],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={disposition === value} className={disposition === value ? 'is-active' : ''} onClick={() => change({ mode: value })}>
            {label}
          </button>
        ))}
      </div>

      <div className="aud-toolbar">
        <form className="seller-search aud-search" role="search" onSubmit={(e) => (e.preventDefault(), change({ search: search.trim() }))}>
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search blocked address, page or file"
            aria-label="Search violation reports"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={80}
          />
          {search && (
            <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => (setSearch(''), change({ search: '' }))}>
              <X size={15} />
            </button>
          )}
        </form>
        <label className="aud-select">
          <span className="sr-only">Directive</span>
          <select value={directive} onChange={(e) => change({ directive: e.target.value })}>
            <option value="">All directives</option>
            {(data?.directives ?? []).concat(directive && !data?.directives.includes(directive) ? [directive] : []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        {filtered && (
          <button type="button" className="btn btn--ghost aud-filters__clear" onClick={clearFilters}>
            <X size={14} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the reports"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading violation reports">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.reports.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck size={26} />}
          title={filtered ? 'No matching reports' : 'No violations reported'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {error ||
            (filtered
              ? 'Try another directive or search.'
              : data.config.reportUri
                ? 'When a browser blocks something on the shop (or would, in Report-Only mode), it appears here.'
                : 'Reporting is off (CSP_REPORT_URI=off).')}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <p className="eml-count" aria-live="polite">
            {data.total.toLocaleString()} {data.total === 1 ? 'violation' : 'violations'}
          </p>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table sec-table">
              <thead>
                <tr>
                  <th>Directive</th>
                  <th>Blocked</th>
                  <th>Page</th>
                  <th>Mode</th>
                  <th>Count</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {data.reports.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Directive">
                      <button type="button" className="sec-directive" title="Show only this directive" onClick={() => change({ directive: r.directive })}>
                        {r.directive}
                      </button>
                    </td>
                    <td data-label="Blocked">
                      <div className="sec-uri">
                        <code title={r.blockedUri}>{r.blockedUri}</code>
                        {r.sourceFile && (
                          <small title={r.sourceFile}>
                            from {r.sourceFile.replace(/^https?:\/\/[^/]+/, '')}
                            {r.line != null && `:${r.line}`}
                          </small>
                        )}
                      </div>
                    </td>
                    <td data-label="Page">
                      <span className="sec-page-uri" title={r.documentUri}>
                        {r.documentUri.replace(/^https?:\/\//, '') || '—'}
                      </span>
                    </td>
                    <td data-label="Mode">
                      <span className={`sec-pill sec-pill--${r.disposition === 'enforce' ? 'fail' : 'warn'}`}>
                        {r.disposition === 'enforce' ? <Ban size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                        {r.disposition === 'enforce' ? 'Blocked' : 'Would block'}
                      </span>
                    </td>
                    <td data-label="Count" className="sec-count">
                      {r.count.toLocaleString()}
                    </td>
                    <td data-label="Last seen">
                      <time dateTime={r.lastSeenAt} title={`First seen ${formatDateTime(r.firstSeenAt)} · last ${formatDateTime(r.lastSeenAt)}`}>
                        {relativeTime(r.lastSeenAt)}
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
