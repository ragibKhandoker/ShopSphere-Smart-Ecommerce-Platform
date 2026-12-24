import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Clock, Inbox, Loader2, Mail, RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { emailLogApi } from '../../api/emailLogApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import Pager from '../../components/common/Pager.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { EmailLog, EmailLogDetail, EmailLogStats, EmailLogStatus, EmailType } from '../../types/email.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { deliveryNote, EMAIL_STATUS_FILTERS, EMAIL_STATUS_LABELS, EMAIL_TYPE_LABELS, EMAIL_TYPES } from '../../utils/emailLogs.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const PER_PAGE = 20;

interface Page {
  logs: EmailLog[];
  total: number;
  pages: number;
}

const isStatus = (v: string | null): v is EmailLogStatus => Boolean(v) && (EMAIL_STATUS_FILTERS as string[]).includes(v as string) && v !== 'all';
const isType = (v: string | null): v is EmailType => Boolean(v) && (EMAIL_TYPES as string[]).includes(v as string);

// /admin/emails: every email ShopSphere queued (order, payment and account emails), whether the mail server
// accepted it, and sending a failed one again. Filters live in the URL, so a link shows the same list.
export default function AdminEmailsPage() {
  const { notify } = useShop();
  const [params, setParams] = useSearchParams();
  const status = isStatus(params.get('status')) ? (params.get('status') as EmailLogStatus) : 'all';
  const type = isType(params.get('type')) ? (params.get('type') as EmailType) : 'all';
  const query = (params.get('search') ?? '').slice(0, 80);
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [stats, setStats] = useState<EmailLogStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, EmailLogDetail | 'error'>>({});
  const [retrying, setRetrying] = useState<string | null>(null);
  // One request per click, however fast the clicks come.
  const busy = useRef(false);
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
          // Any other filter starts again from page 1.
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
        emailLogApi.list({ status, type, search: query, page, limit: PER_PAGE }),
        emailLogApi.stats(),
      ]);
      if (mine !== request.current) return;
      setData({ logs: list.logs, total: list.total, pages: list.pages });
      setStats(numbers.stats);
      if (page > 1 && page > list.pages) change({ page: Math.max(1, list.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, type, query, page, change]);

  useEffect(() => {
    load();
  }, [load]);

  // Typing searches after a short pause.
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => change({ search: search.trim() }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, change]);

  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    // Always fresh: the email may have been sent since.
    setDetails(({ [id]: _old, ...rest }) => rest);
    try {
      const { log } = await emailLogApi.get(id);
      setDetails((d) => ({ ...d, [id]: log }));
    } catch {
      setDetails((d) => ({ ...d, [id]: 'error' }));
    }
  };

  const retry = async (log: EmailLog) => {
    if (busy.current) return;
    busy.current = true;
    setRetrying(log.id);
    try {
      const res = await emailLogApi.retry(log.id);
      setDetails((d) => ({ ...d, [log.id]: res.log }));
      notify(res.message, { title: 'Sending again', variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t send it again', variant: 'error' });
    } finally {
      busy.current = false;
      setRetrying(null);
      load();
    }
  };

  const counts: Record<EmailLogStatus | 'all', number | undefined> = {
    all: stats?.total,
    sent: stats?.sent,
    pending: stats?.pending,
    sending: stats?.sending,
    failed: stats?.failed,
  };
  const filtered = status !== 'all' || type !== 'all' || Boolean(query);

  const refresh = (
    <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
      <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
    </button>
  );

  return (
    <AccountPanel
      title="Email delivery"
      description="Order, payment and account emails, sent in the background. Sent means the mail server accepted it; it can still end up in spam."
      action={refresh}
      className="eml-page"
    >
      <div className="dash-stats eml-stats">
        <StatisticsCard title="All emails" value={stats?.total ?? 0} icon={Mail} tone="primary" hint="Kept for 90 days" loading={!stats} />
        <StatisticsCard title="Sent" value={stats?.sent ?? 0} icon={CheckCircle2} tone="success" hint={`${stats?.today.sent ?? 0} in the last 24 hours`} loading={!stats} />
        <StatisticsCard
          title="Pending"
          value={(stats?.pending ?? 0) + (stats?.sending ?? 0)}
          icon={Clock}
          tone="info"
          hint={stats?.sending ? `${stats.sending} being sent now` : 'Waiting, or between tries'}
          loading={!stats}
        />
        <StatisticsCard title="Failed" value={stats?.failed ?? 0} icon={AlertTriangle} tone="accent" hint={`${stats?.today.failed ?? 0} in the last 24 hours`} loading={!stats} />
      </div>

      <div className="eml-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by delivery status">
          {EMAIL_STATUS_FILTERS.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'is-active' : ''} onClick={() => change({ status: s })}>
              {s === 'all' ? 'All' : EMAIL_STATUS_LABELS[s]}
              <span>{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="eml-toolbar__row">
          <label className="eml-type">
            <span className="sr-only">Email type</span>
            <select value={type} onChange={(e) => change({ type: e.target.value })}>
              <option value="all">All email types</option>
              {EMAIL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMAIL_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <form className="seller-search eml-search" role="search" onSubmit={(e) => (e.preventDefault(), change({ search: search.trim() }))}>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Order number or email address"
              aria-label="Search emails by order number or address"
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
          title="Couldn’t load the emails"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading emails">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.logs.length === 0 ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title={filtered ? 'No matching emails' : 'No emails yet'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={() => (setSearch(''), change({ status: 'all', type: 'all', search: '' }))}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered ? 'Try another status, type or search.' : 'Order confirmations, shipping updates and account emails appear here as soon as they are queued.'}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <p className="eml-count" aria-live="polite">
            {data.total} {data.total === 1 ? 'email' : 'emails'}
          </p>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table eml-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Sent to</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.logs.map((log) => {
                  const detail = details[log.id];
                  const expanded = open === log.id;
                  return (
                    <Fragment key={log.id}>
                      <tr className={expanded ? 'is-open' : ''}>
                        <td data-label="Email">
                          <div className="eml-table__email">
                            <strong>{EMAIL_TYPE_LABELS[log.type]}</strong>
                            {log.subject && <small title={log.subject}>{log.subject}</small>}
                          </div>
                        </td>
                        <td data-label="Sent to">
                          <div className="eml-table__to">
                            <span title={log.recipient}>{log.recipient}</span>
                            {log.orderId && log.orderNumber && (
                              <Link to={`/admin/orders?order=${log.orderId}`} className="admin-table__order" aria-label={`Order ${log.orderNumber}`}>
                                #{log.orderNumber}
                              </Link>
                            )}
                          </div>
                        </td>
                        <td data-label="Status">
                          <div className="eml-table__status">
                            <span className={`eml-badge eml-badge--${log.status}`}>{EMAIL_STATUS_LABELS[log.status]}</span>
                            <small>
                              {deliveryNote(log)}
                              {log.lastAttemptAt && (
                                <>
                                  {' · '}
                                  <time dateTime={log.lastAttemptAt} title={`Last attempt: ${formatDateTime(log.lastAttemptAt)}`}>
                                    {relativeTime(log.lastAttemptAt)}
                                  </time>
                                </>
                              )}
                            </small>
                          </div>
                        </td>
                        <td className="admin-table__actions">
                          <div className="eml-table__buttons">
                            {log.canRetry && (
                              <button type="button" className="btn btn--primary btn--sm" onClick={() => retry(log)} disabled={Boolean(retrying)}>
                                {retrying === log.id ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Send again
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm eml-table__more"
                              aria-expanded={expanded}
                              aria-controls={`eml-${log.id}`}
                              onClick={() => toggle(log.id)}
                            >
                              Details <ChevronDown size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="eml-table__detail" id={`eml-${log.id}`}>
                          <td colSpan={4}>
                            {!detail ? (
                              <span className="eml-muted">
                                <Loader2 size={14} className="spin" aria-hidden="true" /> Loading…
                              </span>
                            ) : detail === 'error' ? (
                              <span className="eml-muted">Couldn’t load the details. Close and open them again.</span>
                            ) : (
                              <EmailDetail log={detail} />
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
    </AccountPanel>
  );
}

/** The whole story of one email. Its contents (names, addresses, order lines) never leave the server. */
function EmailDetail({ log }: { log: EmailLogDetail }) {
  const when = (iso: string | null) => (iso ? formatDateTime(iso) : undefined);
  const rows: [string, string | undefined][] = [
    ['Subject', log.subject ?? undefined],
    ['Queued', when(log.createdAt)],
    ['Last attempt', when(log.lastAttemptAt)],
    ['Next try', when(log.nextAttemptAt)],
    ['Accepted by the mail server', when(log.sentAt)],
    ['Tries', `${log.attempts} of ${log.maxAttempts}`],
    ['Sent again by an admin', log.retries ? `${log.retries}× · last ${when(log.retriedAt)}` : undefined],
    ['Event', log.event],
  ];
  return (
    <div className="eml-detail">
      <dl>
        {rows
          .filter((r): r is [string, string] => Boolean(r[1]))
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {log.lastError && (
        <p className={`eml-detail__error ${log.status === 'sent' ? 'is-past' : ''}`}>
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            <strong>{log.status === 'sent' ? 'An earlier try failed:' : 'Mail server’s answer:'}</strong> {log.lastError}
          </span>
        </p>
      )}
      {log.status === 'failed' && !log.canRetry && (
        <p className="eml-muted">This one can’t be sent again: it failed before failed emails were kept.</p>
      )}
    </div>
  );
}
