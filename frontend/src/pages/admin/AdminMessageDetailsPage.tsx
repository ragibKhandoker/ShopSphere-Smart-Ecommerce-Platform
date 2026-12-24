import { AlertCircle, ArrowLeft, Bell, CalendarClock, CalendarX, Loader2, Mail, Pencil, RotateCcw, Trash2, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminMessageApi, type DeliveryQuery } from '../../api/adminMessageApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import MessageContent from '../../components/messages/MessageContent.tsx';
import MessageStatusBadge, { DeliveryBadge } from '../../components/messages/MessageStatusBadge.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminMessage, DeliveryChannel, DeliveryStatus, MessageDeliveryRow } from '../../types/adminMessage.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, CATEGORY_SETTING, DELIVERY_LABELS, dhakaTime, isDispatched, isEditable } from '../../utils/adminMessages.ts';

const n = (v: number) => v.toLocaleString('en-IN');
const DELIVERY_STATUSES: DeliveryStatus[] = ['sent', 'queued', 'pending', 'skipped', 'failed'];

type Action = 'cancel' | 'delete' | 'retry';

// /admin/messages/:id: one message, how far sending came, and every recipient's delivery on each channel.
export default function AdminMessageDetailsPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { notify } = useShop();
  const [message, setMessage] = useState<AdminMessage | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<Action | ''>('');
  const [busy, setBusy] = useState(false);

  const [filter, setFilter] = useState<DeliveryQuery>({ page: 1 });
  const [rows, setRows] = useState<{ deliveries: MessageDeliveryRow[]; pages: number; total: number } | null>(null);
  const [rowsError, setRowsError] = useState('');
  const [rowsLoading, setRowsLoading] = useState(false);
  const call = useRef(0);

  const load = useCallback(async () => {
    try {
      const res = await adminMessageApi.get(id);
      setMessage(res.message);
      setError('');
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, [id]);

  const loadRows = useCallback(async () => {
    const mine = ++call.current;
    setRowsLoading(true);
    try {
      const res = await adminMessageApi.deliveries(id, { ...filter, limit: 20 });
      if (mine === call.current) {
        setRows({ deliveries: res.deliveries, pages: res.pages, total: res.total });
        setRowsError('');
      }
    } catch (err) {
      if (mine === call.current) setRowsError(readApiError(err).message);
    } finally {
      if (mine === call.current) setRowsLoading(false);
    }
  }, [id, filter]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (message && !message.legacy && message.status !== 'draft') loadRows();
    // Once the message is known, and again when the filter changes.
  }, [loadRows, Boolean(message), message?.legacy]);
  useEffect(() => {
    if (message) document.title = `${message.title} | Admin Messages`;
  }, [message]);

  // While sending, and while emails wait in the queue, the numbers move: look again now and then.
  const moving = message && (message.status === 'sending' || (isDispatched(message.status) && message.stats.email.queued > 0));
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => {
      load();
      loadRows();
    }, 3000);
    return () => clearInterval(timer);
  }, [moving, load, loadRows]);

  const act = async () => {
    if (!asking || busy) return;
    setBusy(true);
    try {
      if (asking === 'delete') {
        const res = await adminMessageApi.remove(id);
        notify(res.message, { title: 'Deleted' });
        navigate('/admin/messages');
        return;
      }
      if (asking === 'cancel') {
        const res = await adminMessageApi.cancel(id);
        setMessage(res.message);
        notify(res.notice, { title: 'Schedule cancelled' });
      } else {
        const res = await adminMessageApi.retryFailed(id);
        setMessage(res.message);
        notify(res.notice, { title: 'Retry started' });
        loadRows();
      }
    } catch (err) {
      notify(readApiError(err).message, { title: 'Not done', variant: 'error' });
      load();
    } finally {
      setBusy(false);
      setAsking('');
    }
  };

  if (error && !message) {
    return (
      <AccountPanel title="Message">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load this message"
          action={
            <Link to="/admin/messages" className="btn btn--ghost">
              All messages
            </Link>
          }
        >
          {error}
        </EmptyState>
      </AccountPanel>
    );
  }
  if (!message) {
    return (
      <AccountPanel title="Message">
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      </AccountPanel>
    );
  }

  const m = message;
  const failed = m.stats.inApp.failed + m.stats.email.failed;
  const sentOut = m.status !== 'draft' && m.status !== 'scheduled' && m.status !== 'cancelled';
  const channelCards: { channel: DeliveryChannel; icon: typeof Bell; label: string; on: boolean; parts: [string, number, string][] }[] = [
    {
      channel: 'inApp',
      icon: Bell,
      label: 'In-app notifications',
      on: m.channels.inApp,
      parts: [
        ['Sent', m.stats.inApp.sent, 'sent'],
        ['Skipped', m.stats.inApp.skipped, 'skipped'],
        ['Failed', m.stats.inApp.failed, 'failed'],
      ],
    },
    {
      channel: 'email',
      icon: Mail,
      label: 'Emails',
      on: m.channels.email,
      parts: [
        ['Accepted', m.stats.email.sent, 'sent'],
        ['In queue', m.stats.email.queued, 'queued'],
        ['Skipped', m.stats.email.skipped, 'skipped'],
        ['Failed', m.stats.email.failed, 'failed'],
      ],
    },
  ];

  return (
    <>
      <AccountPanel
        title={m.title}
        description={`${CATEGORY_LABELS[m.category]} · to ${m.audienceLabel}`}
        action={
          <Link to="/admin/messages" className="btn btn--ghost btn--sm">
            <ArrowLeft size={15} aria-hidden="true" /> All messages
          </Link>
        }
      >
        <div className="msg-hero">
          <div className="msg-hero__status">
            <MessageStatusBadge status={m.status} />
            <span className="msg-muted">
              {m.status === 'scheduled' && m.scheduledAt && (
                <>
                  <CalendarClock size={14} aria-hidden="true" /> Goes out on {dhakaTime(m.scheduledAt)}
                </>
              )}
              {m.status === 'sending' && (
                <>
                  <Loader2 size={14} className="spin" aria-hidden="true" /> Sending to {n(m.stats.recipients)} accounts so far…
                </>
              )}
              {m.sentAt && <>Sent on {dhakaTime(m.sentAt)}</>}
              {m.status === 'draft' && 'Not sent yet'}
              {m.status === 'cancelled' && 'Cancelled before it was sent'}
            </span>
          </div>
          <div className="msg-hero__actions">
            {isEditable(m.status) && (
              <Link to={`/admin/messages/${m.id}/edit`} className="btn btn--primary btn--sm">
                <Pencil size={15} aria-hidden="true" /> {m.status === 'scheduled' ? 'Edit' : 'Edit and send'}
              </Link>
            )}
            {m.status === 'scheduled' && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking('cancel')}>
                <CalendarX size={15} aria-hidden="true" /> Cancel schedule
              </button>
            )}
            {!m.legacy && isDispatched(m.status) && failed > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking('retry')}>
                <RotateCcw size={15} aria-hidden="true" /> Retry {n(failed)} failed
              </button>
            )}
            {(m.status === 'draft' || m.status === 'cancelled') && (
              <button type="button" className="btn btn--ghost btn--sm msg-danger" onClick={() => setAsking('delete')}>
                <Trash2 size={15} aria-hidden="true" /> Delete
              </button>
            )}
          </div>
        </div>

        {sentOut && (
          <div className="msg-channel-stats">
            <div className="msg-channel-stat">
              <span className="acc-stat__icon acc-stat__icon--primary" aria-hidden="true">
                <Users size={20} />
              </span>
              <div>
                <span className="acc-stat__label">Recipients</span>
                <strong>{n(m.stats.recipients)}</strong>
                <small>In the audience when sent</small>
              </div>
            </div>
            {channelCards.map(({ channel, icon: Icon, label, on, parts }) => (
              <div key={channel} className={`msg-channel-stat ${on ? '' : 'is-off'}`}>
                <span className={`acc-stat__icon acc-stat__icon--${on ? 'success' : 'muted'}`} aria-hidden="true">
                  <Icon size={20} />
                </span>
                <div>
                  <span className="acc-stat__label">{label}</span>
                  {on ? (
                    <ul className="msg-channel-stat__parts">
                      {parts.map(([name, value, status]) => (
                        <li key={name}>
                          <button
                            type="button"
                            className={`msg-part msg-part--${status} ${filter.channel === channel && filter.status === status ? 'is-active' : ''}`}
                            onClick={() => setFilter({ channel, status: status as DeliveryStatus, page: 1 })}
                            disabled={m.legacy}
                          >
                            <strong>{n(value)}</strong> {name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <strong className="msg-muted">Not used</strong>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {m.channels.email && sentOut && <p className="msg-muted msg-footnote">“Accepted” means the mail server took the email. Whether it reached the inbox can’t be known.</p>}

        <div className="msg-details">
          <article className="msg-read">
            <span className="msg-read__label">{CATEGORY_LABELS[m.category]}</span>
            <h4>{m.title}</h4>
            {m.channels.email && m.subject !== m.title && (
              <p className="msg-muted">
                <b>Email subject:</b> {m.subject}
              </p>
            )}
            <MessageContent content={m.content} />
            {m.cta && (
              <p className="msg-muted">
                <b>Button:</b> {m.cta.label} → <code>{m.cta.link}</code>
              </p>
            )}
          </article>
          <dl className="msg-facts">
            <div>
              <dt>Recipients</dt>
              <dd>{m.audienceLabel}</dd>
            </div>
            {m.selectedUsers.length > 0 && (
              <div>
                <dt>Selected</dt>
                <dd>
                  {m.selectedUsers
                    .slice(0, 8)
                    .map((u) => u.name)
                    .join(', ')}
                  {m.selectedUsers.length > 8 && ` and ${m.selectedUsers.length - 8} more`}
                </dd>
              </div>
            )}
            <div>
              <dt>Channels</dt>
              <dd>{[m.channels.inApp && 'In-app', m.channels.email && 'Email'].filter(Boolean).join(' and ')}</dd>
            </div>
            <div>
              <dt>Setting</dt>
              <dd>“{CATEGORY_SETTING[m.category]}”</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>
                {dhakaTime(m.createdAt)} by {m.createdBy}
              </dd>
            </div>
            {m.scheduledAt && (
              <div>
                <dt>Scheduled</dt>
                <dd>{dhakaTime(m.scheduledAt)}</dd>
              </div>
            )}
            {m.startedAt && (
              <div>
                <dt>Started</dt>
                <dd>{dhakaTime(m.startedAt)}</dd>
              </div>
            )}
            {m.sentAt && (
              <div>
                <dt>Finished</dt>
                <dd>{dhakaTime(m.sentAt)}</dd>
              </div>
            )}
          </dl>
        </div>
      </AccountPanel>

      {sentOut && (
        <AccountPanel title="Deliveries" description={m.legacy ? undefined : rows ? `${n(rows.total)} shown with these filters` : undefined}>
          {m.legacy ? (
            <EmptyState icon={<Users size={26} />} title="No per-person records">
              This was sent as an announcement, before Admin Messages kept a record for each recipient.
            </EmptyState>
          ) : (
            <>
              <div className="msg-delivery-filters">
                <div className="admin-filters" role="group" aria-label="Channel">
                  {(
                    [
                      [undefined, 'All channels'],
                      ['inApp', 'In-app'],
                      ['email', 'Email'],
                    ] as [DeliveryChannel | undefined, string][]
                  ).map(([value, label]) => (
                    <button key={label} type="button" aria-pressed={filter.channel === value} className={filter.channel === value ? 'is-active' : ''} onClick={() => setFilter((f) => ({ ...f, channel: value, page: 1 }))}>
                      {label}
                    </button>
                  ))}
                </div>
                <select className="camp-select" value={filter.status ?? ''} onChange={(e) => setFilter((f) => ({ ...f, status: (e.target.value || undefined) as DeliveryStatus | undefined, page: 1 }))} aria-label="Delivery status">
                  <option value="">All statuses</option>
                  {DELIVERY_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {DELIVERY_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>

              {rowsError && !rows ? (
                <EmptyState
                  icon={<AlertCircle size={26} />}
                  title="Couldn’t load the deliveries"
                  action={
                    <button type="button" className="btn btn--ghost" onClick={loadRows}>
                      Try again
                    </button>
                  }
                >
                  {rowsError}
                </EmptyState>
              ) : !rows ? (
                <div className="so-skeleton" aria-busy="true" aria-label="Loading deliveries">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="skeleton" />
                  ))}
                </div>
              ) : rows.deliveries.length === 0 ? (
                <EmptyState icon={<Users size={26} />} title="Nothing here">
                  {filter.channel || filter.status ? 'No delivery matches these filters.' : 'No deliveries yet.'}
                </EmptyState>
              ) : (
                <>
                  <div className={`camp-table-wrap ${rowsLoading ? 'is-loading' : ''}`}>
                    <table className="camp-table msg-table">
                      <thead>
                        <tr>
                          <th scope="col">Recipient</th>
                          <th scope="col">Channel</th>
                          <th scope="col">Status</th>
                          <th scope="col">Reason</th>
                          <th scope="col" className="num">
                            Attempts
                          </th>
                          <th scope="col">Last attempt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.deliveries.map((d) => (
                          <tr key={d.id}>
                            <td>
                              <span className="msg-cell">
                                <strong>{d.recipient}</strong>
                                {d.email && <small>{d.email}</small>}
                              </span>
                            </td>
                            <td data-label="Channel">
                              <span className="msg-channel">
                                {d.channel === 'inApp' ? <Bell size={14} aria-hidden="true" /> : <Mail size={14} aria-hidden="true" />}
                                {d.channel === 'inApp' ? 'In-app' : 'Email'}
                              </span>
                            </td>
                            <td data-label="Status">
                              <DeliveryBadge status={d.status} />
                            </td>
                            <td data-label="Reason" className="msg-reason">
                              {d.reason ?? '–'}
                            </td>
                            <td data-label="Attempts" className="num">
                              {d.attempts}
                            </td>
                            <td data-label="Last attempt">{d.lastAttemptAt ? dhakaTime(d.lastAttemptAt) : '–'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pager page={filter.page ?? 1} pages={rows.pages} disabled={rowsLoading} onPage={(page) => setFilter((f) => ({ ...f, page }))} />
                </>
              )}
            </>
          )}
        </AccountPanel>
      )}

      <ConfirmDialog
        open={asking === 'cancel'}
        tone="danger"
        title="Cancel the schedule?"
        message="It won’t be sent. The message is kept: you can edit it and send or schedule it again later."
        confirmLabel="Cancel schedule"
        cancelLabel="Keep it scheduled"
        busy={busy}
        onCancel={() => setAsking('')}
        onConfirm={act}
      />
      <ConfirmDialog
        open={asking === 'delete'}
        title="Delete this message?"
        message={`“${m.title}” will be deleted. It was never sent, so nobody loses anything.`}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setAsking('')}
        onConfirm={act}
      />
      <ConfirmDialog
        open={asking === 'retry'}
        tone="primary"
        title="Retry the failed deliveries?"
        message={`Only the ${n(failed)} failed ${failed === 1 ? 'delivery is' : 'deliveries are'} tried again; nobody who already got it gets it twice. People who switched these messages off since are skipped.`}
        confirmLabel="Retry failed"
        busy={busy}
        onCancel={() => setAsking('')}
        onConfirm={act}
      />
    </>
  );
}
