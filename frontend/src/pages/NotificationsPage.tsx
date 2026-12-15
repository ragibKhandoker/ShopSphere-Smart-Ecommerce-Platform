import { AlertCircle, BellOff, CheckCheck, Loader2, Search, SearchX, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { notificationApi } from '../api/notificationApi.ts';
import AccountPanel, { EmptyState } from '../components/account/AccountPanel.tsx';
import ConfirmDialog from '../components/common/ConfirmDialog.tsx';
import Pagination from '../components/common/Pagination.tsx';
import NotificationItem from '../components/notifications/NotificationItem.tsx';
import NotificationStatCards from '../components/notifications/NotificationStatCards.tsx';
import { useNotifications } from '../context/NotificationContext.tsx';
import { useShop } from '../context/ShopContext.tsx';
import type { Notification, NotificationCategory, NotificationStats, NotificationStatus } from '../types/notification.ts';
import { readApiError } from '../utils/accountValidation.ts';

const STATUSES: [NotificationStatus, string][] = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['read', 'Read'],
];
const CATEGORIES: [NotificationCategory | 'all', string][] = [
  ['all', 'All types'],
  ['orders', 'Orders'],
  ['payments', 'Payments'],
  ['products', 'Products'],
  ['account', 'Account'],
  ['marketplace', 'Marketplace'],
];
const PER_PAGE = 10;

interface Filters {
  status: NotificationStatus;
  category: NotificationCategory | 'all';
  search: string;
  sort: 'newest' | 'oldest';
  page: number;
}
interface PageData {
  notifications: Notification[];
  total: number;
  page: number;
  pages: number;
}

const oneOf = <T extends string>(value: string | null, options: [T, string][]) => options.find(([o]) => o === value)?.[0] ?? options[0][0];

// /account/notifications, and /seller/notifications for sellers. The filters are in the URL, so "back" from an
// order returns to them.
export default function NotificationsPage() {
  const { home, unread, version, setRead, markAllRead, remove, clear, open } = useNotifications();
  const { notify } = useShop();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const filters: Filters = {
    status: oneOf(params.get('status'), STATUSES),
    category: oneOf(params.get('category'), CATEGORIES),
    search: params.get('search') ?? '',
    sort: params.get('sort') === 'oldest' ? 'oldest' : 'newest',
    page: Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1),
  };
  const { status, category, search, sort, page } = filters;

  const [text, setText] = useState(search);
  const [data, setData] = useState<PageData | null>(null);
  const [stats, setStats] = useState<NotificationStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    // Filters changed quickly: only the last answer counts.
    const mine = ++request.current;
    setError('');
    try {
      const [list, numbers] = await Promise.all([
        notificationApi.list({ status, category, search, sort, page, limit: PER_PAGE }),
        notificationApi.stats(),
      ]);
      if (mine !== request.current) return;
      setData(list);
      setStats(numbers.stats);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, category, search, sort, page]);

  useEffect(() => {
    document.title = 'Notifications | ShopSphere';
  }, []);
  // Other filters: the old list is dimmed until the new one is there. A change of one notification, or a new
  // one (`version`), is loaded without that.
  useEffect(() => setLoading(true), [load]);
  useEffect(() => {
    load();
  }, [load, version]);
  useEffect(() => setText(search), [search]);

  const queryFor = (changes: Partial<Filters>) => {
    const next = { ...filters, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.status !== 'all') q.set('status', next.status);
    if (next.category !== 'all') q.set('category', next.category);
    if (next.search) q.set('search', next.search);
    if (next.sort !== 'newest') q.set('sort', next.sort);
    if (next.page > 1) q.set('page', String(next.page));
    return q.toString();
  };
  const go = (changes: Partial<Filters>, replace = false) => setParams(queryFor(changes), { preventScrollReset: true, replace });

  // The last one of the last page was deleted.
  const beyond = data && !loading && data.page === page && page > data.pages ? data.pages : 0;
  useEffect(() => {
    if (beyond) go({ page: beyond }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beyond]);

  if (pathname !== home) return <Navigate to={home} replace />;

  // Shown at once; the list is loaded again as soon as the server has answered.
  const change = (id: string, read: boolean) => {
    setData((d) => d && { ...d, notifications: d.notifications.map((n) => (n.id === id ? { ...n, isRead: read } : n)) });
    void setRead(id, read);
  };
  const drop = async (id: string) => {
    if (await remove(id)) notify('Notification deleted');
  };

  const filtered = status !== 'all' || category !== 'all' || search !== '';
  const statusCount = (s: NotificationStatus) => (s === 'all' ? stats?.total : stats?.[s]) ?? 0;

  return (
    <AccountPanel
      title="Notifications"
      description="Updates about your orders, payments, account and more."
      action={
        <div className="ntf-actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={!unread || marking}
            onClick={async () => {
              setMarking(true);
              if (await markAllRead()) notify('All notifications are marked as read');
              setMarking(false);
            }}
          >
            {marking ? <Loader2 size={15} className="spin" /> : <CheckCheck size={15} />} Mark all as read
          </button>
          <button type="button" className="btn btn--ghost btn--sm ntf-actions__clear" disabled={!stats?.total} onClick={() => setAsking(true)}>
            <Trash2 size={15} /> Clear all
          </button>
        </div>
      }
    >
      <NotificationStatCards stats={stats} />

      <div className="seller-toolbar ntf-toolbar">
        <div className="admin-filters" role="group" aria-label="Read or unread">
          {STATUSES.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => go({ status: value })}>
              {label}
              <span>{statusCount(value)}</span>
            </button>
          ))}
        </div>
        <form
          className="seller-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            go({ search: text.trim() });
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search, or an order number" aria-label="Search notifications" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
          {search && (
            <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ search: '' })}>
              <X size={15} />
            </button>
          )}
        </form>
        <select className="ntf-sort" aria-label="Sort notifications" value={sort} onChange={(e) => go({ sort: e.target.value as Filters['sort'] })}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      <div className="ntf-categories" role="group" aria-label="Type of notification">
        {CATEGORIES.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={category === value} className={category === value ? 'is-active' : ''} onClick={() => go({ category: value })}>
            {label}
            {value !== 'all' && Boolean(stats?.byCategory[value]) && <span>{stats?.byCategory[value]}</span>}
          </button>
        ))}
      </div>

      {error && !data?.notifications.length ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your notifications"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="ntf-skeleton" aria-busy="true" aria-label="Loading notifications">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.notifications.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX size={26} />}
            title="Nothing found"
            action={
              <Link to={home} className="btn btn--ghost">
                Show all notifications
              </Link>
            }
          >
            {search ? 'Try another word or order number.' : status === 'unread' ? 'You’ve read everything here.' : 'No notification matches these filters.'}
          </EmptyState>
        ) : (
          <EmptyState icon={<BellOff size={26} />} title="No notifications yet">
            When something happens with your orders or your account, you’ll see it here.
          </EmptyState>
        )
      ) : (
        <>
          <ul className={`ntf-list ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.notifications.map((n) => (
              <NotificationItem key={n.id} notification={n} onOpen={open} onRead={change} onDelete={drop} />
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `${home}?${queryFor({ page: p })}`} />
        </>
      )}

      <ConfirmDialog
        open={asking}
        title="Delete all notifications?"
        message={`Your whole history (${stats?.total ?? 0}) will be deleted, also what the current filters don’t show. This can’t be undone.`}
        confirmLabel="Delete all"
        busy={clearing}
        onCancel={() => setAsking(false)}
        onConfirm={async () => {
          setClearing(true);
          const done = await clear();
          setClearing(false);
          setAsking(false);
          if (done) notify('All notifications are deleted');
        }}
      />
    </AccountPanel>
  );
}
