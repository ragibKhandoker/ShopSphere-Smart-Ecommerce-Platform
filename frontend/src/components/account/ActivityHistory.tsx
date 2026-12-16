import { Activity, AlertCircle, AlertTriangle, CheckCircle2, History, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { auditLogApi } from '../../api/auditLogApi.ts';
import type { AuditCategory, MyActivityEntry } from '../../types/auditLog.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { AUDIT_ACTION_LABELS, AUDIT_CATEGORIES, AUDIT_CATEGORY_LABELS, AUDIT_STATUS_LABELS } from '../../utils/auditLog.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import Pager from '../common/Pager.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';

const PER_PAGE = 8;

interface Props {
  /** Changing it reloads the list (e.g. after a password change). */
  reloadKey?: number;
}

const STATUS_ICONS = { SUCCESS: CheckCircle2, FAILED: XCircle, WARNING: AlertTriangle } as const;

// "Recent activity": the account's own sign-ins, changes and warnings, from the audit log. Only this account's:
// the server takes whose from the session. Something the owner doesn't recognise is a reason to change the
// password.
export default function ActivityHistory({ reloadKey = 0 }: Props) {
  const [category, setCategory] = useState<'all' | AuditCategory>('all');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MyActivityEntry[] | null>(null);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const res = await auditLogApi.myActivity({ category, page, limit: PER_PAGE });
      if (mine !== request.current) return;
      setItems(res.activity);
      setPages(res.pages);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [category, page]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const hasWarning = items?.some((i) => i.status !== 'SUCCESS');

  return (
    <AccountPanel
      title="Recent activity"
      description="Sign-ins, security changes and account updates on your account. If you don’t recognise something, change your password and sign out other devices."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="aud-mine"
    >
      <div className="admin-filters aud-mine__tabs" role="tablist" aria-label="Filter activity">
        {(['all', ...AUDIT_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={category === c}
            className={category === c ? 'is-active' : ''}
            onClick={() => (setCategory(c), setPage(1))}
          >
            {c === 'all' ? 'All' : AUDIT_CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>

      {error && !items ? (
        <EmptyState
          icon={<AlertCircle size={24} />}
          title="Couldn’t load your activity"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !items ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading activity">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<History size={24} />} title="No activity here yet">
          {category === 'all' ? 'Your sign-ins and account changes will appear here.' : 'Nothing in this category yet.'}
        </EmptyState>
      ) : (
        <>
          {hasWarning && page === 1 && category === 'all' && (
            <p className="aud-mine__hint">
              <AlertTriangle size={15} aria-hidden="true" /> Some recent events need a look. Was it you?
            </p>
          )}
          <ol className={`aud-mine__list ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {items.map((item) => {
              const Icon = STATUS_ICONS[item.status] ?? Activity;
              return (
                <li key={item.id} className={`aud-mine__item aud-mine__item--${item.status.toLowerCase()}`}>
                  <span className="aud-mine__icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <div className="aud-mine__body">
                    <p className="aud-mine__title">
                      <strong>{AUDIT_ACTION_LABELS[item.action] ?? item.action}</strong>
                      {item.status !== 'SUCCESS' && <span className={`aud-status aud-status--${item.status.toLowerCase()}`}>{AUDIT_STATUS_LABELS[item.status]}</span>}
                    </p>
                    {item.description && <p className="aud-mine__desc">{item.description}</p>}
                    <p className="aud-mine__meta">
                      <span>{item.device}</span>
                      {item.ipAddress && <span>IP {item.ipAddress}</span>}
                    </p>
                  </div>
                  <time className="aud-mine__time" dateTime={item.createdAt} title={formatDateTime(item.createdAt)}>
                    {relativeTime(item.createdAt)}
                  </time>
                </li>
              );
            })}
          </ol>
          {error && (
            <p className="eml-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <Pager page={page} pages={pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </AccountPanel>
  );
}
