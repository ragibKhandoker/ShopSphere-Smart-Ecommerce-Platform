import type { Notification } from '../../types/notification.ts';
import NotificationCard, { type NotificationCardProps } from './NotificationCard.tsx';

interface NotificationListProps extends Omit<NotificationCardProps, 'notification'> {
  notifications: Notification[];
  /** Other filters are on their way: the list is dimmed until then. */
  loading: boolean;
}

export default function NotificationList({ notifications, loading, ...actions }: NotificationListProps) {
  return (
    <ul className={`ntf-list ${loading ? 'is-loading' : ''}`} aria-busy={loading} aria-label="Notifications">
      {notifications.map((n) => (
        <NotificationCard key={n.id} notification={n} {...actions} />
      ))}
    </ul>
  );
}

/** Shown before the first page arrives. */
export function NotificationListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <ul className="ntf-list" aria-busy="true" aria-label="Loading notifications">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="ntf-item ntf-item--skeleton" aria-hidden="true">
          <span className="skeleton ntf-item__skeleton-icon" />
          <div className="ntf-item__text">
            <span className="skeleton ntf-item__skeleton-line" style={{ width: '38%' }} />
            <span className="skeleton ntf-item__skeleton-line" style={{ width: '86%' }} />
            <span className="skeleton ntf-item__skeleton-line ntf-item__skeleton-line--small" style={{ width: '30%' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
