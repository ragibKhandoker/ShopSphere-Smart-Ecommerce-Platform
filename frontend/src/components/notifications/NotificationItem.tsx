import { ChevronRight, Loader2, Mail, MailOpen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Notification, NotificationCategory } from '../../types/notification.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { timeAgo } from '../../utils/relativeTime.ts';
import NotificationIcon from './NotificationIcon.tsx';

const CATEGORY: Record<NotificationCategory, string> = {
  orders: 'Orders',
  payments: 'Payments',
  products: 'Products',
  account: 'Account',
  marketplace: 'Marketplace',
};

interface NotificationItemProps {
  notification: Notification;
  onOpen: (notification: Notification) => void;
  onRead: (id: string, read: boolean) => void;
  onDelete: (id: string) => Promise<void>;
}

/** One card of the notifications page. All of it opens the page it is about. */
export default function NotificationItem({ notification: n, onOpen, onRead, onDelete }: NotificationItemProps) {
  const [deleting, setDeleting] = useState(false);
  const title = (
    <>
      {n.title}
      {!n.isRead && <span className="sr-only"> (unread)</span>}
    </>
  );
  return (
    <li className={`ntf-item ${n.isRead ? '' : 'is-unread'}`}>
      <NotificationIcon type={n.type} />
      <div className="ntf-item__text">
        {n.link ? (
          // A real link, so it opens in a new tab as well.
          <Link to={n.link} className="ntf-item__open" onClick={() => !n.isRead && onRead(n.id, true)}>
            {title}
          </Link>
        ) : (
          <button type="button" className="ntf-item__open" onClick={() => onOpen(n)}>
            {title}
          </button>
        )}
        <p>{n.message}</p>
        <small>
          <span className="ntf-item__category">{CATEGORY[n.category]}</span>
          <time dateTime={n.createdAt}>
            {timeAgo(n.createdAt)} · {formatDateTime(n.createdAt)}
          </time>
          {n.gone && <em>{n.productId ? 'Product' : 'Order'} no longer available</em>}
        </small>
      </div>
      <div className="ntf-item__actions">
        <button
          type="button"
          onClick={() => onRead(n.id, !n.isRead)}
          aria-label={`Mark “${n.title}” as ${n.isRead ? 'unread' : 'read'}`}
          title={n.isRead ? 'Mark as unread' : 'Mark as read'}
        >
          {n.isRead ? <Mail size={17} /> : <MailOpen size={17} />}
        </button>
        <button
          type="button"
          className="is-danger"
          disabled={deleting}
          onClick={async () => {
            setDeleting(true);
            await onDelete(n.id);
            setDeleting(false);
          }}
          aria-label={`Delete “${n.title}”`}
          title="Delete"
        >
          {deleting ? <Loader2 size={17} className="spin" /> : <Trash2 size={17} />}
        </button>
      </div>
      {n.link && <ChevronRight size={18} className="ntf-item__go" aria-hidden="true" />}
    </li>
  );
}
