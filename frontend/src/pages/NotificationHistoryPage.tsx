import { CheckCheck, Loader2, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import AccountPanel from '../components/account/AccountPanel.tsx';
import PushNotificationSettings from '../components/notifications/PushNotificationSettings.tsx';
import ClearAllConfirmationModal from '../components/notifications/ClearAllConfirmationModal.tsx';
import NotificationEmptyState from '../components/notifications/NotificationEmptyState.tsx';
import NotificationFilters from '../components/notifications/NotificationFilters.tsx';
import NotificationList, { NotificationListSkeleton } from '../components/notifications/NotificationList.tsx';
import NotificationPagination from '../components/notifications/NotificationPagination.tsx';
import NotificationStatCards from '../components/notifications/NotificationStatCards.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.tsx';
import { useShop } from '../context/ShopContext.tsx';
import useNotificationHistory from '../hooks/useNotificationHistory.ts';
import type { Notification } from '../types/notification.ts';
import { DEFAULT_FILTERS, isFiltered } from '../utils/notifications.ts';

// /account/notifications, and /seller/notifications for sellers: every notification of the signed-in account,
// with filters that work together and are kept in the URL. Changes show at once; the server's answer (and the
// live events of other tabs, NotificationContext) keep the list and the unread count right.
export default function NotificationHistoryPage() {
  const { home, unread, version, setRead, markAllRead, remove, clear, open } = useNotifications();
  const { user } = useAuth();
  const { notify } = useShop();
  const { pathname } = useLocation();
  const { filters, data, setData, stats, loading, error, reload, go, hrefFor } = useNotificationHistory(version);

  const [marking, setMarking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [clearing, setClearing] = useState(false);
  // Set at once, before the buttons show as disabled: a repeated click sends nothing.
  const pending = useRef(false);

  useEffect(() => {
    document.title = 'Notification History | ShopSphere';
  }, []);

  if (pathname !== home) return <Navigate to={home} replace />;

  const patch = (change: (n: Notification) => Notification | null) =>
    setData((d) => d && { ...d, notifications: d.notifications.flatMap((n) => change(n) ?? []) });

  // Shown at once. If the server refuses, the context says so and the list is loaded again.
  const changeRead = async (id: string, read: boolean) => {
    patch((n) => (n.id === id ? { ...n, isRead: read } : n));
    if (await setRead(id, read)) notify(read ? 'Marked as read' : 'Marked as unread');
  };
  const drop = async (id: string) => {
    if (!(await remove(id))) return;
    patch((n) => (n.id === id ? null : n));
    notify('Notification deleted');
  };
  const readAll = async () => {
    if (pending.current) return;
    pending.current = true;
    setMarking(true);
    const done = await markAllRead();
    pending.current = false;
    setMarking(false);
    if (!done) return;
    patch((n) => ({ ...n, isRead: true }));
    notify('All notifications are marked as read');
  };
  const clearAll = async () => {
    if (pending.current) return;
    pending.current = true;
    setClearing(true);
    const done = await clear();
    pending.current = false;
    setClearing(false);
    setAsking(false);
    if (!done) return;
    setData((d) => d && { ...d, notifications: [], total: 0, page: 1, pages: 1 });
    notify('Your notification history was cleared');
  };
  const clearFilters = () => go({ ...DEFAULT_FILTERS, limit: filters.limit, sort: filters.sort });

  const total = stats?.total ?? 0;
  const hint = filters.search
    ? `Nothing matches “${filters.search}”. Try another word or an order number.`
    : filters.status === 'unread'
      ? 'You’ve read everything here.'
      : 'No notification matches these filters.';

  return (
    <AccountPanel
      className="ntf-page"
      title="Notification History"
      description={
        <>
          View and manage all your notifications.{' '}
          {stats && (
            <span className="ntf-page__summary">
              {total} total · {unread} unread
            </span>
          )}
        </>
      }
      action={
        <div className="ntf-actions">
          {user?.role !== 'admin' && (
            <Link to="/settings/notifications" className="btn btn--ghost btn--sm">
              <SlidersHorizontal size={15} aria-hidden="true" /> Settings
            </Link>
          )}
          <button type="button" className="btn btn--ghost btn--sm" disabled={!unread || marking} onClick={readAll}>
            {marking ? <Loader2 size={15} className="spin" /> : <CheckCheck size={15} />} Mark all as read
          </button>
          <button type="button" className="btn btn--ghost btn--sm ntf-actions__clear" disabled={!total || clearing} onClick={() => setAsking(true)}>
            <Trash2 size={15} /> Clear all notifications
          </button>
        </div>
      }
    >
      {/* Admins have no settings page (their notifications are their work): push notifications are turned on here. */}
      {user?.role === 'admin' && <PushNotificationSettings compact />}

      <NotificationStatCards stats={stats} />

      <NotificationFilters filters={filters} stats={stats} showAllCategories={user?.role === 'seller'} onChange={go} onClear={clearFilters} />

      {error && !data?.notifications.length ? (
        <NotificationEmptyState kind="error" message={error} onRetry={reload} />
      ) : !data ? (
        <NotificationListSkeleton />
      ) : data.notifications.length === 0 ? (
        isFiltered(filters) ? <NotificationEmptyState kind="filtered" hint={hint} onClear={clearFilters} /> : <NotificationEmptyState kind="empty" />
      ) : (
        <>
          <NotificationList notifications={data.notifications} loading={loading} onOpen={open} onRead={changeRead} onDelete={drop} />
          <NotificationPagination
            page={data.page}
            pages={data.pages}
            total={data.total}
            limit={filters.limit}
            hrefFor={(page) => `${home}${hrefFor({ page })}`}
            onLimit={(limit) => go({ limit })}
          />
        </>
      )}

      <ClearAllConfirmationModal open={asking} total={total} busy={clearing} onCancel={() => setAsking(false)} onConfirm={clearAll} />
    </AccountPanel>
  );
}
