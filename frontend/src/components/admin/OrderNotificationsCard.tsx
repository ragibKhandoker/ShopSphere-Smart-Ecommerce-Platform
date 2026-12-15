import { ArrowRight, BellRing, ClipboardList, HelpCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import { notificationApi } from '../../api/notificationApi.ts';
import { useNotifications } from '../../context/NotificationContext.tsx';
import type { Notification } from '../../types/notification.ts';
import { formatCount } from '../../utils/dashboard.ts';
import { relativeTime } from '../../utils/notifications.ts';
import NotificationIcon from '../notifications/NotificationIcon.tsx';
import ChartCard from './ChartCard.tsx';

const SHOWN = 5;
const REFRESH_MS = 60_000;

interface Numbers {
  recent: Notification[];
  unread: number;
  openRequests: number;
}

/**
 * The admin's order notifications on the dashboard: how many are new, the latest ones, and the cancellation
 * requests still waiting for an answer. Loaded again whenever a notification arrives live or is read.
 */
export default function OrderNotificationsCard() {
  const { version, home, open } = useNotifications();
  const [data, setData] = useState<Numbers | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [recent, unread, requests] = await Promise.all([
        notificationApi.list({ category: 'orders', limit: SHOWN }),
        notificationApi.list({ category: 'orders', status: 'unread', limit: 1 }),
        cancellationApi.requests({ status: 'open', limit: 1 }),
      ]);
      if (mine !== request.current) return;
      setData({ recent: recent.notifications, unread: unread.total, openRequests: requests.total });
      setFailed(false);
    } catch {
      if (mine === request.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  // A seller answering a request sends the admin no notification, so the waiting count is also
  // checked when the admin comes back to the tab and once a minute while the tab is visible.
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') load();
    };
    const timer = window.setInterval(visible, REFRESH_MS);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [load]);

  return (
    <ChartCard
      title="Order notifications"
      subtitle="New orders, cancellation requests, payments and failed deliveries, as they happen."
      className="dash-card--orders-feed"
      footer={
        <Link to={`${home}?category=orders`} className="btn btn--ghost btn--sm">
          All order notifications <ArrowRight size={14} aria-hidden="true" />
        </Link>
      }
    >
      <div className="dash-feed__tiles">
        <Link to={`${home}?category=orders&status=unread`} className="dash-feed__tile">
          <span className="so-card__icon so-card__icon--primary" aria-hidden="true">
            <BellRing size={18} />
          </span>
          <span>
            <strong>{data ? formatCount(data.unread) : '–'}</strong>
            <small>New order notifications</small>
          </span>
        </Link>
        <Link to="/admin/cancellations?tab=requests" className={`dash-feed__tile ${data?.openRequests ? 'is-attention' : ''}`}>
          <span className="so-card__icon so-card__icon--warning" aria-hidden="true">
            <HelpCircle size={18} />
          </span>
          <span>
            <strong>{data ? formatCount(data.openRequests) : '–'}</strong>
            <small>Cancellation requests waiting</small>
          </span>
        </Link>
      </div>

      {failed && !data ? (
        <p className="dash-feed__note" role="alert">
          Couldn’t load the notifications.{' '}
          <button type="button" className="acc-link" onClick={load}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <div className="dash-feed__loading" aria-busy="true" aria-label="Loading order notifications">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.recent.length === 0 ? (
        <p className="dash-feed__note">
          <ClipboardList size={18} aria-hidden="true" /> No order notifications yet. New orders appear here the moment they’re placed.
        </p>
      ) : (
        <ul className="dash-feed">
          {data.recent.map((n) => (
            <li key={n.id}>
              <button type="button" className={n.isRead ? '' : 'is-unread'} onClick={() => open(n)}>
                <NotificationIcon type={n.type} size={16} />
                <span className="dash-feed__text">
                  <strong>{n.title}</strong>
                  <span>{n.message}</span>
                </span>
                <span className="dash-feed__meta">
                  {n.order && <b>#{n.order.orderNumber}</b>}
                  <time dateTime={n.createdAt}>{relativeTime(n.createdAt)}</time>
                </span>
                {!n.isRead && (
                  <span className="ntf-dot">
                    <span className="sr-only">Unread</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}
