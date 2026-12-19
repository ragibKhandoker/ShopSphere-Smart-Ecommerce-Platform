import { AlertCircle, ArrowRight, BellOff, Check, Loader2, PackageX, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi } from '../../../api/sellerApi.ts';
import { useNotifications } from '../../../context/NotificationContext.tsx';
import type { InventoryAlert, InventoryAlertType } from '../../../types/inventoryAlert.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { relativeTime } from '../../../utils/notifications.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import { EmptyState } from '../../account/AccountPanel.tsx';
import Pager from '../../common/Pager.tsx';

type Page = Awaited<ReturnType<typeof sellerApi.alerts>>;
type Filter = 'all' | 'unread' | InventoryAlertType;

const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['low_stock', 'Low stock'],
  ['sold_out', 'Sold out'],
];

// Every alert so far, newest first. The same notifications as in the bell: reading one here reads it there.
export default function AlertHistory({ onUnread }: { onUnread: (unread: number) => void }) {
  const { version, apply } = useNotifications();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  /** The alert, or 'all', that is being marked as read. */
  const [busy, setBusy] = useState('');
  const asked = useRef(0);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setLoading(true);
    setError('');
    try {
      const res = await sellerApi.alerts({ ...(filter === 'unread' ? { status: 'unread' } : { type: filter }), page, limit: 8 });
      if (asked.current !== mine) return;
      onUnread(res.unread);
      if (!res.alerts.length && page > 1) return setPage(Math.min(page - 1, res.pages));
      setData(res);
    } catch (err) {
      if (asked.current === mine) setError(readApiError(err).message);
    } finally {
      if (asked.current === mine) setLoading(false);
    }
  }, [filter, page, onUnread]);

  // `version`: a new alert arrived live, or one was read in the bell or another tab.
  useEffect(() => {
    load();
  }, [load, version]);

  const read = async (id: string) => {
    setBusy(id);
    await apply(() => (id === 'all' ? sellerApi.readAllAlerts() : sellerApi.readAlert(id)), 'Couldn’t mark it as read');
    setBusy('');
  };

  return (
    <>
      <div className="seller-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter alerts">
          {FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={filter === value ? 'is-active' : ''}
              onClick={() => {
                setFilter(value);
                setPage(1);
              }}
            >
              {label} {value === 'unread' && data && data.unread > 0 && <span>{data.unread}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => read('all')} disabled={!data?.unread || Boolean(busy)}>
          {busy === 'all' ? <Loader2 size={15} className="spin" /> : <Check size={15} aria-hidden="true" />} Mark all as read
        </button>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your alerts"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="inv-skeleton" aria-busy="true" aria-label="Loading alerts">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.alerts.length === 0 ? (
        <EmptyState icon={<BellOff size={26} />} title={filter === 'unread' ? 'You’re all caught up' : 'No alerts yet'}>
          {filter === 'unread' ? 'You’ve read every alert.' : 'When a product runs low or sells out, the alert appears here and in your notifications.'}
        </EmptyState>
      ) : (
        <>
          <ul className={`inv-alerts ${loading ? 'is-loading' : ''}`}>
            {data.alerts.map((a) => (
              <AlertRow key={a.id} alert={a} busy={busy === a.id} disabled={Boolean(busy)} onRead={() => read(a.id)} />
            ))}
          </ul>
          <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </>
  );
}

function AlertRow({ alert: a, busy, disabled, onRead }: { alert: InventoryAlert; busy: boolean; disabled: boolean; onRead: () => void }) {
  const soldOut = a.type === 'sold_out';
  const Icon = soldOut ? PackageX : TriangleAlert;
  return (
    <li className={`inv-alert ${a.isRead ? '' : 'is-unread'}`}>
      <span className={`inv-alert__icon inv-alert__icon--${a.type}`} aria-hidden="true">
        <Icon size={19} />
      </span>
      <div className="inv-alert__text">
        <h4>
          {a.title}
          {!a.isRead && <span className="inv-alert__new">New</span>}
        </h4>
        <p>{a.message}</p>
        <small>
          <time dateTime={a.createdAt} title={formatDateTime(a.createdAt)}>
            {relativeTime(a.createdAt)}
          </time>
          {a.stockQuantity !== null && <> · Stock at that moment: {a.stockQuantity}</>}
          {!a.link && <> · This product was deleted</>}
        </small>
      </div>
      <div className="inv-alert__actions">
        {!a.isRead && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRead} disabled={disabled} aria-label={`Mark as read: ${a.message}`}>
            {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} aria-hidden="true" />} Mark read
          </button>
        )}
        {a.link && (
          <Link to={a.link} className="acc-link" onClick={() => !a.isRead && onRead()} aria-label={`Manage ${a.productName}`}>
            Manage product <ArrowRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>
    </li>
  );
}
