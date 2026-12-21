import { ArrowRight, Bell, BellOff, CheckCheck, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { notificationApi } from '../../api/notificationApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useNotifications } from '../../context/NotificationContext.tsx';
import type { Notification } from '../../types/notification.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { actionLabel, relativeTime } from '../../utils/notifications.ts';
import NotificationIcon from './NotificationIcon.tsx';
import UnreadCount from './UnreadCount.tsx';

const SHOWN = 6;

/** The bell in the header, with the latest notifications under it. Nothing for guests. */
export default function NotificationBell() {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <BellMenu /> : null;
}

function BellMenu() {
  const { unread, version, arrivals, home, markAllRead, open: openOne } = useNotifications();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setError('');
    try {
      const { notifications } = await notificationApi.list({ limit: SHOWN });
      if (mine === request.current) setItems(notifications);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => setOpen(false), [location.key]);
  useEffect(() => {
    if (open) load();
  }, [open, version, load]);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="ntf-bell" ref={box} data-tour="bell">
      <button
        type="button"
        ref={button}
        className="header__circle header__icon-btn"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Notifications, ${unread} unread`}
      >
        <Bell key={arrivals} size={20} className={arrivals ? 'ntf-ring' : undefined} aria-hidden="true" />
        <UnreadCount />
      </button>

      {open && (
        <div className="ntf-panel" role="dialog" aria-label="Latest notifications">
          <header>
            <strong>Notifications</strong>
            {unread > 0 && (
              <button
                type="button"
                disabled={marking}
                onClick={async () => {
                  setMarking(true);
                  await markAllRead();
                  setMarking(false);
                }}
              >
                {marking ? <Loader2 size={14} className="spin" /> : <CheckCheck size={14} />} Mark all as read
              </button>
            )}
          </header>

          {items?.length ? (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={n.isRead ? '' : 'is-unread'}
                    onClick={() => {
                      setOpen(false);
                      openOne(n);
                    }}
                  >
                    <NotificationIcon type={n.type} size={17} />
                    <span className="ntf-panel__text">
                      <strong>{n.title}</strong>
                      <span>{n.message}</span>
                      <span className="ntf-panel__meta">
                        {n.order && <b>#{n.order.orderNumber}</b>}
                        <time dateTime={n.createdAt}>{relativeTime(n.createdAt)}</time>
                        {n.order && n.link && (
                          <span className="ntf-panel__go" aria-hidden="true">
                            {actionLabel(n)} <ArrowRight size={12} />
                          </span>
                        )}
                      </span>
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
          ) : error ? (
            <div className="ntf-panel__note" role="alert">
              <p>{error}</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
                Try again
              </button>
            </div>
          ) : items ? (
            <div className="ntf-panel__note">
              <BellOff size={24} aria-hidden="true" />
              <p>You have no notifications yet.</p>
            </div>
          ) : (
            <div className="ntf-panel__loading" aria-busy="true" aria-label="Loading notifications">
              {[0, 1, 2].map((i) => (
                <span key={i} className="skeleton" />
              ))}
            </div>
          )}

          <Link to={home} className="ntf-panel__all">
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
