import { ArrowRight, Loader2, Mail, MailOpen, Star, Trash2, Truck } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Notification } from '../../types/notification.ts';
import { CATEGORY_LABELS, actionLabel, relativeTime, secondaryAction, trackingText } from '../../utils/notifications.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';
import NotificationIcon from './NotificationIcon.tsx';

export interface NotificationCardProps {
  notification: Notification;
  /** No page to open: says why (it was deleted). */
  onOpen: (notification: Notification) => void;
  /** Resolve when the server has answered. */
  onRead: (id: string, read: boolean) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}

/**
 * One notification. The title opens what it is about, as does the action button; both mark it as read.
 * Title and message are shown as text, never as HTML. A button is disabled until its request is answered,
 * so clicking twice sends one request.
 */
export default function NotificationCard({ notification: n, onOpen, onRead, onDelete }: NotificationCardProps) {
  const [busy, setBusy] = useState<'read' | 'delete' | null>(null);
  // Set at once, before React shows the button as disabled: a second click in between does nothing.
  const pending = useRef(false);
  const action = actionLabel(n);
  const second = secondaryAction(n);
  const tracking = trackingText(n);
  const markOpened = () => {
    if (!n.isRead) void onRead(n.id, true);
  };
  const run = async (what: 'read' | 'delete', work: () => Promise<unknown>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(what);
    try {
      await work();
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const title = (
    <>
      {n.title}
      {!n.isRead && <span className="sr-only"> (unread)</span>}
    </>
  );
  return (
    <li className={`ntf-item ${n.isRead ? '' : 'is-unread'} ${busy === 'delete' ? 'is-leaving' : ''}`}>
      <NotificationIcon type={n.type} />
      <div className="ntf-item__text">
        <div className="ntf-item__head">
          {n.link ? (
            // A real link, so it opens in a new tab as well.
            <Link to={n.link} className="ntf-item__open" onClick={markOpened}>
              {title}
            </Link>
          ) : (
            <button type="button" className="ntf-item__open" onClick={() => onOpen(n)}>
              {title}
            </button>
          )}
          {!n.isRead && (
            <span className="ntf-item__new" aria-hidden="true">
              New
            </span>
          )}
        </div>
        <p>{n.message}</p>
        {n.priceDrop && (
          <p className="ntf-item__price">
            <strong>{formatPrice(n.priceDrop.currentPrice)}</strong>
            <del>{formatPrice(n.priceDrop.previousPrice)}</del>
            <em>−{n.priceDrop.discountPercentage}%</em>
          </p>
        )}
        <small>
          <span className="ntf-item__category">{CATEGORY_LABELS[n.category]}</span>
          {n.order && <span className="ntf-item__order">#{n.order.orderNumber}</span>}
          {tracking && (
            <span className="ntf-item__tracking">
              <Truck size={13} aria-hidden="true" /> {tracking}
            </span>
          )}
          <time dateTime={n.createdAt}>
            {relativeTime(n.createdAt)} <span className="ntf-item__date">· {formatDateTime(n.createdAt)}</span>
          </time>
          {n.gone && <em>{n.productId ? 'Product' : 'Order'} no longer available</em>}
        </small>
        {action && n.link && (
          <div className="ntf-item__buttons">
            <Link to={n.link} className="btn btn--ghost btn--sm ntf-item__action" onClick={markOpened}>
              {action} <ArrowRight size={14} aria-hidden="true" />
            </Link>
            {second && (
              <Link to={second.to} className="btn btn--ghost btn--sm ntf-item__action" onClick={markOpened}>
                <Star size={14} aria-hidden="true" /> {second.label}
              </Link>
            )}
          </div>
        )}
      </div>
      <div className="ntf-item__actions">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run('read', () => onRead(n.id, !n.isRead))}
          aria-label={`Mark “${n.title}” as ${n.isRead ? 'unread' : 'read'}`}
          title={n.isRead ? 'Mark as unread' : 'Mark as read'}
        >
          {busy === 'read' ? <Loader2 size={17} className="spin" /> : n.isRead ? <Mail size={17} /> : <MailOpen size={17} />}
        </button>
        <button
          type="button"
          className="is-danger"
          disabled={busy !== null}
          onClick={() => run('delete', () => onDelete(n.id))}
          aria-label={`Delete “${n.title}”`}
          title="Delete"
        >
          {busy === 'delete' ? <Loader2 size={17} className="spin" /> : <Trash2 size={17} />}
        </button>
      </div>
    </li>
  );
}
