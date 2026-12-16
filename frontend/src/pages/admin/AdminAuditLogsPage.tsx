import {
  Activity,
  AlertCircle,
  Eye,
  FileSearch,
  Filter,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { auditLogApi } from '../../api/auditLogApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import { SeverityBadge, StatusBadge } from '../../components/admin/AuditBadges.tsx';
import AuditLogDetailsDialog from '../../components/admin/AuditLogDetailsDialog.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import Pager from '../../components/common/Pager.tsx';
import type { AuditCategory, AuditLogEntry, AuditLogQuery, AuditLogStats, AuditSeverity, AuditStatus } from '../../types/auditLog.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import {
  ACTIONS_BY_CATEGORY,
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABELS,
  AUDIT_SEVERITIES,
  AUDIT_SEVERITY_LABELS,
  AUDIT_STATUSES,
  AUDIT_STATUS_LABELS,
  resourceLabel,
} from '../../utils/auditLog.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDate, formatDateTime } from '../../utils/orderStatus.ts';

const PAGE_SIZES = [20, 50, 100] as const;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[0-9a-f]{24}$/i;

interface Page {
  logs: AuditLogEntry[];
  total: number;
  pages: number;
  stats: AuditLogStats;
  user?: { id: string; name: string; email: string } | null;
}

const oneOf = <T extends string>(value: string | null, options: readonly T[]): T | undefined =>
  value && (options as readonly string[]).includes(value) ? (value as T) : undefined;

// /admin/audit-logs: who did what and when, failed sign-ins and refused requests. Read only: nobody can
// change or delete a record. Filters live in the URL, so a link shows the same list.
export default function AdminAuditLogsPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'security' ? 'security' : 'all';
  const userId = ID_RE.test(params.get('user') ?? '') ? (params.get('user') as string) : '';
  const query = (params.get('search') ?? '').slice(0, 80);
  const category = oneOf<AuditCategory>(params.get('category'), AUDIT_CATEGORIES);
  const status = oneOf<AuditStatus>(params.get('status'), AUDIT_STATUSES);
  const severity = oneOf<AuditSeverity>(params.get('severity'), AUDIT_SEVERITIES);
  const action = oneOf(params.get('action'), AUDIT_ACTIONS);
  const from = DAY_RE.test(params.get('from') ?? '') ? (params.get('from') as string) : '';
  const to = DAY_RE.test(params.get('to') ?? '') ? (params.get('to') as string) : '';
  const ip = (params.get('ip') ?? '').slice(0, 64);
  const sortOrder = params.get('sort') === 'oldest' ? 'asc' : 'desc';
  const limit = (PAGE_SIZES as readonly number[]).includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 20;
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [alerts, setAlerts] = useState<AuditLogEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const [ipText, setIpText] = useState(ip);
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const request = useRef(0);

  const change = useCallback(
    (next: Record<string, string | number | null | undefined>) => {
      setParams(
        (old) => {
          const p = new URLSearchParams(old);
          for (const [k, v] of Object.entries(next)) {
            if (v == null || v === '' || v === 'all' || (k === 'page' && v === 1) || (k === 'limit' && v === 20) || (k === 'sort' && v === 'newest')) p.delete(k);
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
    const filters: AuditLogQuery = {
      search: query,
      category,
      status,
      severity,
      action,
      from: from || undefined,
      to: to || undefined,
      ip: ip || undefined,
      sortOrder,
      page,
      limit,
    };
    try {
      const list = userId
        ? await auditLogApi.forUser(userId, filters)
        : view === 'security'
          ? await auditLogApi.securityEvents(filters)
          : await auditLogApi.list(filters);
      if (mine !== request.current) return;
      if ('stats' in list) setData({ logs: list.logs, total: list.total, pages: list.pages, stats: list.stats });
      else setData((old) => ({ logs: list.logs, total: list.total, pages: list.pages, stats: old?.stats ?? emptyStats, user: list.user }));
      if (page > 1 && page > list.pages) change({ page: Math.max(1, list.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [userId, view, query, category, status, severity, action, from, to, ip, sortOrder, page, limit, change]);

  // The latest alerts, beside the full list: what needs a look first.
  const loadAlerts = useCallback(async () => {
    try {
      const res = await auditLogApi.securityEvents({ limit: 5, sortOrder: 'desc' });
      setAlerts(res.logs.filter((l) => l.status !== 'SUCCESS'));
    } catch {
      setAlerts([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (view === 'all' && !userId) loadAlerts();
  }, [view, userId, loadAlerts]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => change({ search: search.trim() }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, change]);

  useEffect(() => setIpText(ip), [ip]);

  const refresh = () => {
    load();
    if (view === 'all' && !userId) loadAlerts();
  };

  const filtered = Boolean(query || category || status || severity || action || from || to || ip);
  const clearFilters = () => {
    setSearch('');
    setIpText('');
    change({ search: '', category: '', status: '', severity: '', action: '', from: '', to: '', ip: '' });
  };
  const stats = userId ? null : data?.stats;
  const actionChoices = category ? ACTIONS_BY_CATEGORY[category] : AUDIT_ACTIONS;

  return (
    <AccountPanel
      title="Audit Logs & Security Events"
      description="Sign-ins, account changes, store activity and refused requests, recorded by the server. Records can’t be edited or deleted."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="aud-page"
    >
      {/* Not while the first load failed: the error below says why there are no numbers. */}
      {!userId && !(error && !data) && (
        <div className="dash-stats aud-stats">
          <StatisticsCard title="Total events" value={stats?.total ?? 0} icon={Activity} tone="primary" hint={`${stats?.last24h.total ?? 0} in the last 24 hours`} loading={!stats} />
          <StatisticsCard title="Successful" value={stats?.successful ?? 0} icon={ShieldCheck} tone="success" hint="Completed as asked" loading={!stats} />
          <StatisticsCard title="Failed" value={stats?.failed ?? 0} icon={XCircle} tone="accent" hint={`${stats?.last24h.failed ?? 0} in the last 24 hours`} loading={!stats} />
          <StatisticsCard
            title="Security alerts"
            value={stats?.securityAlerts ?? 0}
            icon={ShieldAlert}
            tone="info"
            hint={`${stats?.last24h.securityAlerts ?? 0} in the last 24 hours`}
            loading={!stats}
          />
        </div>
      )}

      {view === 'all' && !userId && alerts && alerts.length > 0 && (
        <section className="aud-alerts" aria-labelledby="aud-alerts-title">
          <div className="aud-alerts__head">
            <h3 id="aud-alerts-title">
              <ShieldAlert size={17} aria-hidden="true" /> Latest security alerts
            </h3>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => change({ view: 'security' })}>
              View all security events
            </button>
          </div>
          <ul>
            {alerts.map((a) => (
              <li key={a.id}>
                <button type="button" className={`aud-alert aud-alert--${a.severity}`} onClick={() => setSelected(a)}>
                  <SeverityBadge severity={a.severity} />
                  <span className="aud-alert__text">
                    <strong>{AUDIT_ACTION_LABELS[a.action] ?? a.action}</strong>
                    <small>
                      {a.userEmail || a.userName || 'No signed-in user'}
                      {a.ipAddress && ` · ${a.ipAddress}`}
                    </small>
                  </span>
                  <time dateTime={a.createdAt} title={formatDateTime(a.createdAt)}>
                    {relativeTime(a.createdAt)}
                  </time>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {userId ? (
        <div className="aud-user-chip">
          <UserRound size={16} aria-hidden="true" />
          <span>
            Activity of <strong>{data?.user?.name ?? 'this account'}</strong>
            {data?.user?.email && <small> · {data.user.email}</small>}
          </span>
          <Link to={`/admin/users/${userId}`} className="aud-user-chip__link">
            Open user
          </Link>
          <button type="button" className="aud-user-chip__close" aria-label="Show everyone’s activity" onClick={() => change({ user: '' })}>
            <X size={15} />
          </button>
        </div>
      ) : (
        <div className="admin-filters aud-views" role="tablist" aria-label="What to show">
          <button type="button" role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'is-active' : ''} onClick={() => change({ view: 'all', severity: '' })}>
            All activity
          </button>
          <button type="button" role="tab" aria-selected={view === 'security'} className={view === 'security' ? 'is-active' : ''} onClick={() => change({ view: 'security' })}>
            <ShieldAlert size={14} aria-hidden="true" /> Security events
          </button>
        </div>
      )}

      <div className="aud-toolbar">
        <form className="seller-search aud-search" role="search" onSubmit={(e) => (e.preventDefault(), change({ search: search.trim() }))}>
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search by name or email"
            aria-label="Search audit records by user name or email"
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
          <span className="sr-only">Sort</span>
          <select value={sortOrder === 'asc' ? 'oldest' : 'newest'} onChange={(e) => change({ sort: e.target.value })}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        <button
          type="button"
          className={`btn btn--ghost aud-filter-toggle ${filtered ? 'is-filtered' : ''}`}
          aria-expanded={showFilters}
          aria-controls="aud-filters"
          onClick={() => setShowFilters((s) => !s)}
        >
          <Filter size={15} aria-hidden="true" /> Filters{filtered && <span className="aud-filter-toggle__dot" aria-label="(active)" />}
        </button>
      </div>

      <div id="aud-filters" className={`aud-filters ${showFilters ? 'is-open' : ''}`}>
        <Field label="Category">
          <select value={category ?? 'all'} onChange={(e) => change({ category: e.target.value, action: '' })}>
            <option value="all">All categories</option>
            {AUDIT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {AUDIT_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Action">
          <select value={action ?? 'all'} onChange={(e) => change({ action: e.target.value })}>
            <option value="all">All actions</option>
            {(category ? [category] : AUDIT_CATEGORIES).map((c) => (
              <optgroup key={c} label={AUDIT_CATEGORY_LABELS[c]}>
                {ACTIONS_BY_CATEGORY[c]
                  .filter((a) => actionChoices.includes(a))
                  .map((a) => (
                    <option key={a} value={a}>
                      {AUDIT_ACTION_LABELS[a]}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={status ?? 'all'} onChange={(e) => change({ status: e.target.value })}>
            <option value="all">All statuses</option>
            {AUDIT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {AUDIT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        {(view === 'security' || severity) && (
          <Field label="Severity">
            <select value={severity ?? 'all'} onChange={(e) => change({ severity: e.target.value })}>
              <option value="all">Any severity</option>
              {AUDIT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {AUDIT_SEVERITY_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="From">
          <input type="date" value={from} max={to || undefined} onChange={(e) => change({ from: e.target.value })} />
        </Field>
        <Field label="To">
          <input type="date" value={to} min={from || undefined} onChange={(e) => change({ to: e.target.value })} />
        </Field>
        <Field label="IP address">
          <form onSubmit={(e) => (e.preventDefault(), change({ ip: ipText.trim() }))} className="aud-ip">
            <input
              type="text"
              inputMode="decimal"
              placeholder="e.g. 203.0.113.7"
              value={ipText}
              maxLength={64}
              onChange={(e) => setIpText(e.target.value)}
              onBlur={() => ipText.trim() !== ip && change({ ip: ipText.trim() })}
            />
          </form>
        </Field>
        <Field label="Per page">
          <select value={limit} onChange={(e) => change({ limit: Number(e.target.value) })}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        {filtered && (
          <button type="button" className="btn btn--ghost btn--sm aud-filters__clear" onClick={clearFilters}>
            <X size={14} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the audit log"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading audit records">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.logs.length === 0 ? (
        <EmptyState
          icon={<FileSearch size={26} />}
          title={filtered ? 'No matching records' : view === 'security' ? 'No security events' : 'No activity yet'}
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
              ? 'Try another date range, category or search.'
              : view === 'security'
                ? 'Failed sign-ins, refused requests and other warnings appear here.'
                : 'Sign-ins, account changes and store activity appear here as they happen.')}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <p className="eml-count" aria-live="polite">
            {data.total.toLocaleString()} {data.total === 1 ? 'record' : 'records'}
          </p>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table aud-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Action</th>
                  <th>Category</th>
                  <th>Resource</th>
                  <th>IP address</th>
                  <th>Status</th>
                  <th>Date &amp; time</th>
                  <th aria-label="Details" />
                </tr>
              </thead>
              <tbody>
                {data.logs.map((log) => (
                  <tr key={log.id} className={log.status !== 'SUCCESS' ? `is-${log.status.toLowerCase()}` : undefined}>
                    <td data-label="User">
                      <div className="aud-user">
                        <strong>{log.userName || (log.userId ? 'Unknown user' : 'Not signed in')}</strong>
                        {log.userEmail && <small title={log.userEmail}>{log.userEmail}</small>}
                      </div>
                    </td>
                    <td data-label="Action">
                      <div className="aud-action">
                        <strong>{AUDIT_ACTION_LABELS[log.action] ?? log.action}</strong>
                        {(view === 'security' || log.category === 'security') && log.severity !== 'info' && <SeverityBadge severity={log.severity} />}
                      </div>
                    </td>
                    <td data-label="Category">
                      <span className={`aud-cat aud-cat--${log.category}`}>{AUDIT_CATEGORY_LABELS[log.category]}</span>
                    </td>
                    <td data-label="Resource">
                      {log.resourceType ? (
                        <span className="aud-resource" title={log.resourceId || undefined}>
                          {resourceLabel(log.resourceType)}
                          {log.resourceId && <code>…{log.resourceId.slice(-6)}</code>}
                        </span>
                      ) : (
                        <span className="aud-muted">—</span>
                      )}
                    </td>
                    <td data-label="IP address">
                      {log.ipAddress ? (
                        <button type="button" className="aud-ip-link" title="Show only this IP address" onClick={() => change({ ip: log.ipAddress })}>
                          {log.ipAddress}
                        </button>
                      ) : (
                        <span className="aud-muted">—</span>
                      )}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={log.status} />
                    </td>
                    <td data-label="Date & time">
                      <time className="aud-time" dateTime={log.createdAt} title={`${formatDateTime(log.createdAt)} · ${relativeTime(log.createdAt)}`}>
                        <span>{formatDate(log.createdAt)}</span>
                        <small>{new Date(log.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small>
                      </time>
                    </td>
                    <td className="admin-table__actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm aud-details-btn"
                        onClick={() => setSelected(log)}
                        aria-label={`Details of ${AUDIT_ACTION_LABELS[log.action] ?? log.action}`}
                        title="Details"
                      >
                        <Eye size={14} aria-hidden="true" /> <span className="aud-details-btn__text">Details</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={(p) => change({ page: p })} />
        </>
      )}

      <AuditLogDetailsDialog
        log={selected}
        onClose={() => setSelected(null)}
        onShowUser={(id) => {
          setSelected(null);
          change({ user: id, view: '' });
        }}
      />
    </AccountPanel>
  );
}

const emptyStats: AuditLogStats = { total: 0, successful: 0, failed: 0, securityAlerts: 0, last24h: { total: 0, failed: 0, securityAlerts: 0 } };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="aud-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
