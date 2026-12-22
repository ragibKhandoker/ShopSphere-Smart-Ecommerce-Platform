import { AlertCircle, ArrowLeft, ArrowUpRight, Bell, CheckCheck, Megaphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { messageApi } from '../../api/adminMessageApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import MessageContent from '../../components/messages/MessageContent.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import type { ReceivedMessage } from '../../types/adminMessage.ts';
import { ApiError } from '../../api/client.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, dhakaTime, isPromotional } from '../../utils/adminMessages.ts';

/** Where the notification history of each kind of account is. */
const HISTORY: Record<string, string> = { seller: '/seller/notifications', admin: '/account/notifications', customer: '/account/notifications' };

// /messages/:id: a message from the ShopSphere team, as its recipient reads it. The notification and the email link
// here. Opening it marks its notification read. Anyone it wasn't sent to gets "not found".
export default function ReceivedMessagePage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [message, setMessage] = useState<ReceivedMessage | null>(null);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    setMessage(null);
    setError(null);
    (async () => {
      try {
        const res = await messageApi.get(id);
        if (!live) return;
        setMessage(res.message);
        document.title = `${res.message.title} | ShopSphere`;
        if (!res.message.isRead) {
          // The bell's count follows through the live connection.
          messageApi.markRead(id).then(
            () => live && setMessage((m) => (m ? { ...m, isRead: true } : m)),
            () => {},
          );
        }
      } catch (err) {
        if (live) setError({ message: readApiError(err).message, missing: err instanceof ApiError && err.status === 404 });
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);

  const history = HISTORY[(user as { role?: string } | null)?.role ?? 'customer'] ?? '/account/notifications';
  const back = (
    <Link to={history} className="btn btn--ghost btn--sm">
      <ArrowLeft size={15} aria-hidden="true" /> Notifications
    </Link>
  );

  if (error) {
    return (
      <AccountPanel title="Message" action={back}>
        <EmptyState
          icon={error.missing ? <Megaphone size={26} /> : <AlertCircle size={26} />}
          title={error.missing ? 'This message isn’t available' : 'Couldn’t open this message'}
          action={
            <Link to={history} className="btn btn--ghost">
              Go to your notifications
            </Link>
          }
        >
          {error.missing ? 'It may not have been sent to this account. Check that you are signed in with the account that got it.' : error.message}
        </EmptyState>
      </AccountPanel>
    );
  }

  if (!message) {
    return (
      <AccountPanel title="Message" action={back}>
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      </AccountPanel>
    );
  }

  const external = message.cta && !message.cta.link.startsWith('/');
  return (
    <AccountPanel title="Message from ShopSphere" action={back}>
      <article className="msg-read msg-read--page">
        <div className="msg-read__meta">
          <span className={`msg-read__label ${isPromotional(message.category) ? 'is-promo' : ''}`}>{CATEGORY_LABELS[message.category]}</span>
          <time dateTime={message.receivedAt}>{dhakaTime(message.receivedAt)}</time>
          {message.notificationId && (
            <span className="msg-read__state">
              {message.isRead ? <CheckCheck size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />} {message.isRead ? 'Read' : 'New'}
            </span>
          )}
        </div>
        <h2>{message.title}</h2>
        <MessageContent content={message.content} />
        {message.cta &&
          (external ? (
            <a href={message.cta.link} className="btn btn--primary" target="_blank" rel="noopener noreferrer nofollow">
              {message.cta.label} <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          ) : (
            <Link to={message.cta.link} className="btn btn--primary">
              {message.cta.label}
            </Link>
          ))}
        <p className="msg-read__foot">
          Sent by the ShopSphere team. Choose which messages you get in your{' '}
          <Link to={user && (user as { role?: string }).role === 'admin' ? '/account/notifications' : '/settings/notifications'}>notification settings</Link>.
        </p>
      </article>
    </AccountPanel>
  );
}
