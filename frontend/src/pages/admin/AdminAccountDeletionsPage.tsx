import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Clock, Inbox, Loader2, RefreshCw, RotateCcw, Search, UserX, X, XCircle } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { accountDeletionAdminApi } from '../../api/accountDataApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminDeletionDetail, AdminDeletionRequest, AdminDeletionStats, DeletionStatus } from '../../types/accountData.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { DELETION_STATUS_LABELS, DELETION_STEP_LABELS, deletionEventText } from '../../utils/accountData.ts';
import { formatDate, formatDateTime } from '../../utils/orderStatus.ts';

const PER_PAGE = 20;
const STATUS_FILTERS = ['all', 'pending', 'processing', 'failed', 'completed', 'cancelled'] as const;
type Filter = (typeof STATUS_FILTERS)[number];
const isFilter = (v: string | null): v is Filter => (STATUS_FILTERS as readonly string[]).includes(v ?? '');

interface Page {
  requests: AdminDeletionRequest[];
  total: number;
  pages: number;
}

// /admin/account-deletions: closed accounts, their grace period and the deletion job, step by step. Shows
// no names or addresses (only the end of the account id) and can retry a failed deletion; nothing that was
// deleted can be brought back from here.
export default function AdminAccountDeletionsPage() {
  const { notify } = useShop();
  const [params, setParams] = useSearchParams();
  const status: Filter = isFilter(params.get('status')) ? (params.get('status') as Filter) : 'all';
  const query = (params.get('search') ?? '').slice(0, 80);
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [stats, setStats] = useState<AdminDeletionStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, AdminDeletionDetail | 'error'>>({});
  const [confirm, setConfirm] = useState<AdminDeletionRequest | null>(null);
  const [retrying, setRetrying] = useState(false);
  const request = useRef(0);

  const change = useCallback(
    (next: Record<string, string | number | null>) => {
      setParams(
        (old) => {
          const p = new URLSearchParams(old);
          for (const [k, v] of Object.entries(next)) {
            if (v === null || v === '' || v === 'all' || (k === 'page' && v === 1)) p.delete(k);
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
      const [list, numbers] = await Promise.all([
        accountDeletionAdminApi.list({ status, search: query, page, limit: PER_PAGE }),
        accountDeletionAdminApi.stats(),
      ]);
      if (mine !== request.current) return;
      setData({ requests: list.requests, total: list.total, pages: list.pages });
      setStats(numbers.stats);
      if (page > 1 && page > list.pages) change({ page: Math.max(1, list.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, query, page, change]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => change({ search: search.trim() }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, change]);

  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setDetails(({ [id]: _old, ...rest }) => rest);
    try {
      const { request: detail } = await accountDeletionAdminApi.get(id);
      setDetails((d) => ({ ...d, [id]: detail }));
    } catch {
      setDetails((d) => ({ ...d, [id]: 'error' }));
    }
  };

  const retry = async () => {
    if (!confirm || retrying) return;
    setRetrying(true);
    try {
      const res = await accountDeletionAdminApi.retry(confirm.id);
      setDetails((d) => ({ ...d, [confirm.id]: res.request }));
      setOpen(confirm.id);
      notify(res.message, { title: res.request.status === 'failed' ? 'Retry failed' : 'Deletion retried', variant: res.request.status === 'failed' ? 'error' : 'success' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t retry', variant: 'error' });
    } finally {
      setRetrying(false);
      setConfirm(null);
      load();
    }
  };

  const counts: Record<Filter, number | undefined> = {
    all: stats?.total,
    pending: stats?.pending,
    processing: stats?.processing,
    failed: stats?.failed,
    completed: stats?.completed,
    cancelled: stats?.cancelled,
  };
  const filtered = status !== 'all' || Boolean(query);

  return (
    <AccountPanel
      title="Account deletions"
      description={`Accounts their owners closed. Each is deleted after a ${stats?.graceDays ?? 30}-day grace period; orders and payments are kept, anonymized.`}
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="del-page"
    >
      <div className="dash-stats">
        <StatisticsCard title="All requests" value={stats?.total ?? 0} icon={UserX} tone="primary" hint="Since the feature started" loading={!stats} />
        <StatisticsCard
          title="In grace period"
          value={stats?.pending ?? 0}
          icon={Clock}
          tone="info"
          hint={stats?.processing ? `${stats.processing} being deleted now` : 'Can still be cancelled by the owner'}
          loading={!stats}
        />
        <StatisticsCard title="Deleted" value={stats?.completed ?? 0} icon={CheckCircle2} tone="success" hint={stats?.failed ? `${stats.failed} failed: retry below` : 'No failures'} loading={!stats} />
        <StatisticsCard title="Cancelled" value={stats?.cancelled ?? 0} icon={XCircle} tone="accent" hint="Owners who came back" loading={!stats} />
      </div>

      <div className="eml-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by status">
          {STATUS_FILTERS.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'is-active' : ''} onClick={() => change({ status: s })}>
              {s === 'all' ? 'All' : DELETION_STATUS_LABELS[s]}
              <span>{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="eml-toolbar__row">
          <form className="seller-search eml-search" role="search" onSubmit={(e) => (e.preventDefault(), change({ search: search.trim() }))}>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Request id or account reference"
              aria-label="Search by request id or account reference"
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
        </div>
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the deletion requests"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading deletion requests">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.requests.length === 0 ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title={filtered ? 'No matching requests' : 'No accounts closed yet'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={() => (setSearch(''), change({ status: 'all', search: '' }))}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered ? 'Try another status or search.' : 'When a customer or seller closes their account, the request and its deletion appear here.'}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <p className="eml-count" aria-live="polite">
            {data.total} {data.total === 1 ? 'request' : 'requests'}
          </p>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table del-table">
              <thead>
                <tr>
                  <th>Request</th>
                  <th>Account</th>
                  <th>Requested</th>
                  <th>Deletion date</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.requests.map((r) => {
                  const expanded = open === r.id;
                  const detail = details[r.id];
                  return (
                    <Fragment key={r.id}>
                      <tr className={expanded ? 'is-open' : ''}>
                        <td data-label="Request">
                          <code className="del-id" title={r.id}>
                            #{r.id.slice(-8)}
                          </code>
                        </td>
                        <td data-label="Account">
                          <div className="del-account">
                            <code title="Last 8 characters of the account id">#{r.userRef}</code>
                            <small>{r.role}</small>
                          </div>
                        </td>
                        <td data-label="Requested">
                          <time dateTime={r.requestedAt}>{formatDate(r.requestedAt)}</time>
                        </td>
                        <td data-label="Deletion date">
                          <time dateTime={r.completedAt ?? r.scheduledDeletionAt}>{formatDate(r.completedAt ?? r.scheduledDeletionAt)}</time>
                          {r.status === 'cancelled' && r.cancelledAt && <small className="del-muted">cancelled {formatDate(r.cancelledAt)}</small>}
                        </td>
                        <td data-label="Status">
                          <span className={`pd-badge pd-badge--${badgeTone(r.status)}`}>{DELETION_STATUS_LABELS[r.status]}</span>
                          {(r.status === 'processing' || r.status === 'failed') && (
                            <small className="del-muted">
                              {r.stepsDone} of {r.stepsTotal} steps{r.lastErrorCode ? ` · ${r.lastErrorCode}` : ''}
                            </small>
                          )}
                        </td>
                        <td className="admin-table__actions">
                          <div className="eml-table__buttons">
                            {r.canRetry && (
                              <button type="button" className="btn btn--primary btn--sm" onClick={() => setConfirm(r)} disabled={retrying}>
                                <RotateCcw size={14} aria-hidden="true" /> Retry
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm eml-table__more"
                              aria-expanded={expanded}
                              aria-controls={`del-${r.id}`}
                              onClick={() => toggle(r.id)}
                            >
                              Details <ChevronDown size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="eml-table__detail" id={`del-${r.id}`}>
                          <td colSpan={6}>
                            {!detail ? (
                              <span className="del-muted">
                                <Loader2 size={14} className="spin" aria-hidden="true" /> Loading…
                              </span>
                            ) : detail === 'error' ? (
                              <span className="del-muted">Couldn’t load the details. Close and open them again.</span>
                            ) : (
                              <DeletionDetail request={detail} />
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={(p) => change({ page: p })} />
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        tone="primary"
        title="Retry this deletion?"
        message="The deletion continues from the step that failed. Steps already done are not run again, and nothing deleted can be restored. Your name is recorded on the request."
        confirmLabel={retrying ? 'Retrying…' : 'Retry deletion'}
        busy={retrying}
        onConfirm={retry}
        onCancel={() => setConfirm(null)}
      />
    </AccountPanel>
  );
}

const badgeTone = (s: DeletionStatus) => (s === 'pending' ? 'processing' : s === 'processing' ? 'pending' : s);

function DeletionDetail({ request }: { request: AdminDeletionDetail }) {
  return (
    <div className="del-detail">
      <section>
        <h4>Steps</h4>
        <ol className="del-steps">
          {request.steps.map((s) => (
            <li key={s.step} className={s.doneAt ? 'is-done' : ''}>
              {s.doneAt ? <CheckCircle2 size={15} aria-hidden="true" /> : <span className="del-steps__dot" aria-hidden="true" />}
              <span>{DELETION_STEP_LABELS[s.step]}</span>
              {s.doneAt && <small>{s.count ? `${s.count} records · ` : ''}{formatDateTime(s.doneAt)}</small>}
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h4>History</h4>
        <ol className="del-events">
          {request.events.map((e, i) => (
            <li key={i} className={`del-events__item del-events__item--${e.type}`}>
              {e.type === 'failed' ? <AlertTriangle size={14} aria-hidden="true" /> : <span className="del-steps__dot" aria-hidden="true" />}
              <span>{deletionEventText(e)}</span>
              <time dateTime={e.at}>{formatDateTime(e.at)}</time>
            </li>
          ))}
        </ol>
        {request.attempts > 0 && <p className="del-muted">Attempts: {request.attempts}</p>}
      </section>
    </div>
  );
}
