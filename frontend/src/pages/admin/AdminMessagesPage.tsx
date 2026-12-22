import { AlertCircle, Bell, CalendarClock, CheckCheck, Eye, Hourglass, Mail, MailCheck, Megaphone, Pencil, Plus, Search, SearchX, Send, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminMessageApi } from '../../api/adminMessageApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import MessageStatusBadge from '../../components/messages/MessageStatusBadge.tsx';
import type { AdminMessageStatusFilter, AdminMessageSummary } from '../../types/adminMessage.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, dhakaTime, isEditable, STATUS_LABELS, STATUS_TABS } from '../../utils/adminMessages.ts';

type Page = Awaited<ReturnType<typeof adminMessageApi.list>>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const n = (v: number | undefined) => (v === undefined ? '–' : v.toLocaleString('en-IN'));

/** When it went, or will go. */
const whenOf = (m: AdminMessageSummary) => {
  if (m.sentAt) return { label: 'Sent', at: m.sentAt };
  if (m.status === 'scheduled' && m.scheduledAt) return { label: 'Scheduled for', at: m.scheduledAt };
  if (m.status === 'sending') return { label: 'Sending since', at: m.createdAt };
  return { label: 'Created', at: m.createdAt };
};

/** Delivered / failed, both channels together, for the table. */
const deliveredOf = (m: AdminMessageSummary) => m.stats.inApp.sent + m.stats.email.sent;
const failedOf = (m: AdminMessageSummary) => m.stats.inApp.failed + m.stats.email.failed;

// /admin/messages: every message sent to users (docs/ADMIN_MESSAGES.md), with how its deliveries went. Old
// announcements are listed too, as sent.
export default function AdminMessagesPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') as AdminMessageStatusFilter | null;
  const status: AdminMessageStatusFilter = rawStatus && (STATUS_TABS as readonly string[]).includes(rawStatus) ? rawStatus : 'all';
  const q = params.get('q') ?? '';
  const from = DAY.test(params.get('from') ?? '') ? params.get('from')! : '';
  const to = DAY.test(params.get('to') ?? '') ? params.get('to')! : '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState(q);
  const call = useRef(0);

  const load = useCallback(async () => {
    const mine = ++call.current;
    setLoading(true);
    setError('');
    try {
      const next = await adminMessageApi.list({ status, q: q || undefined, from: from || undefined, to: to || undefined, page, limit: 10 });
      if (mine === call.current) setData(next);
    } catch (err) {
      if (mine === call.current) setError(readApiError(err).message);
    } finally {
      if (mine === call.current) setLoading(false);
    }
  }, [status, q, from, to, page]);

  useEffect(() => {
    document.title = 'Admin Messages | Admin';
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(q), [q]);

  // While something is being sent, its numbers move: look again now and then.
  const sending = data?.messages.some((m) => m.status === 'sending');
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [sending, load]);

  type Changes = { status?: AdminMessageStatusFilter; q?: string; from?: string; to?: string; page?: number };
  const queryFor = (changes: Changes) => {
    const next = { status, q, from, to, page: 1, ...changes };
    const query = new URLSearchParams();
    if (next.status !== 'all') query.set('status', next.status);
    if (next.q) query.set('q', next.q);
    if (next.from) query.set('from', next.from);
    if (next.to) query.set('to', next.to);
    if (next.page > 1) query.set('page', String(next.page));
    return query.toString();
  };
  const go = (changes: Changes) => setParams(queryFor(changes), { preventScrollReset: true });

  const o = data?.overview;
  const cards = [
    { label: 'Messages sent', value: o?.messagesSent, note: 'Finished sending', icon: Send, tone: 'primary' },
    { label: 'In-app delivered', value: o?.inAppSent, note: 'Saved in the inbox', icon: Bell, tone: 'success' },
    { label: 'Emails accepted', value: o?.emailsSent, note: 'By the mail server; not proof of reaching the inbox', icon: MailCheck, tone: 'success' },
    { label: 'Emails in queue', value: o?.emailsQueued, note: 'Waiting to be sent', icon: Hourglass, tone: 'accent' },
    { label: 'Failed deliveries', value: o?.failed, note: 'Can be retried from the message', icon: XCircle, tone: 'danger' },
    { label: 'Scheduled', value: o?.scheduled, note: 'Waiting for their time', icon: CalendarClock, tone: 'muted' },
  ];
  const filtered = Boolean(q || from || to || status !== 'all');

  return (
    <AccountPanel
      title="Admin Messages"
      description="Send a notification, an email or both to everyone, a role, a group or chosen accounts — now or at a set time. People’s notification settings are always respected."
      action={
        <Link to="/admin/messages/new" className="btn btn--primary btn--sm">
          <Plus size={16} aria-hidden="true" /> New message
        </Link>
      }
    >
      <div className="acc-stats msg-stats" aria-busy={!o}>
        {cards.map(({ label, value, note, icon: Icon, tone }) => (
          <div key={label} className="acc-stat">
            <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
              <Icon size={20} />
            </span>
            <span className="acc-stat__text">
              <span className="acc-stat__label">{label}</span>
              <strong>{n(value)}</strong>
              <small>{note}</small>
            </span>
          </div>
        ))}
      </div>

      <div className="admin-filters msg-tabs" role="group" aria-label="Filter by status">
        {STATUS_TABS.map((value) => (
          <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => go({ status: value })}>
            {value === 'all' ? 'All' : STATUS_LABELS[value]}
            {data && <span className="msg-tabs__count">{data.counts[value]}</span>}
          </button>
        ))}
      </div>

      <div className="seller-toolbar msg-toolbar">
        <form
          className="seller-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            go({ q: text.trim() });
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search by title or subject" aria-label="Search messages" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
          {q && (
            <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ q: '' })}>
              <X size={15} />
            </button>
          )}
        </form>
        <div className="msg-dates">
          <label>
            <span>From</span>
            <input type="date" value={from} max={to || undefined} onChange={(e) => go({ from: e.target.value })} aria-label="Created from" />
          </label>
          <label>
            <span>To</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => go({ to: e.target.value })} aria-label="Created until" />
          </label>
          {(from || to) && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => go({ from: '', to: '' })}>
              Clear dates
            </button>
          )}
        </div>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the messages"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading messages">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.messages.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX size={26} />}
            title="No messages here"
            action={
              <Link to="/admin/messages" className="btn btn--ghost">
                Show all messages
              </Link>
            }
          >
            Try another status, search or date.
          </EmptyState>
        ) : (
          <EmptyState
            icon={<Megaphone size={26} />}
            title="No messages yet"
            action={
              <Link to="/admin/messages/new" className="btn btn--primary">
                <Plus size={16} aria-hidden="true" /> Write your first message
              </Link>
            }
          >
            Tell customers about an offer, warn sellers about maintenance, or write to a few accounts.
          </EmptyState>
        )
      ) : (
        <>
          <div className={`camp-table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="camp-table msg-table">
              <thead>
                <tr>
                  <th scope="col">Message</th>
                  <th scope="col">Recipients</th>
                  <th scope="col">Channels</th>
                  <th scope="col">Status</th>
                  <th scope="col">Date</th>
                  <th scope="col">Delivery</th>
                  <th scope="col" className="camp-table__actions">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.messages.map((m) => {
                  const when = whenOf(m);
                  const failed = failedOf(m);
                  return (
                    <tr key={m.id}>
                      <td>
                        <Link to={`/admin/messages/${m.id}`} className="msg-cell">
                          <strong>{m.title}</strong>
                          <small>
                            {CATEGORY_LABELS[m.category]} · by {m.createdBy}
                            {m.legacy && ' · announcement'}
                          </small>
                        </Link>
                      </td>
                      <td data-label="Recipients">
                        {m.audienceLabel}
                        {m.stats.recipients > 0 && <small className="msg-muted"> · {m.stats.recipients.toLocaleString('en-IN')}</small>}
                      </td>
                      <td data-label="Channels">
                        <span className="msg-channels">
                          {m.channels.inApp && (
                            <span title="In-app notification">
                              <Bell size={15} aria-hidden="true" />
                              <span className="sr-only">In-app</span>
                            </span>
                          )}
                          {m.channels.email && (
                            <span title="Email">
                              <Mail size={15} aria-hidden="true" />
                              <span className="sr-only">Email</span>
                            </span>
                          )}
                        </span>
                      </td>
                      <td data-label="Status">
                        <MessageStatusBadge status={m.status} />
                      </td>
                      <td data-label={when.label}>
                        <span className="msg-when">
                          <small>{when.label}</small>
                          <time dateTime={when.at}>{dhakaTime(when.at)}</time>
                        </span>
                      </td>
                      <td data-label="Delivery">
                        {m.status === 'draft' || m.status === 'scheduled' || m.status === 'cancelled' ? (
                          <span className="msg-muted">Not sent yet</span>
                        ) : (
                          <span className="msg-delivery">
                            <span>{deliveredOf(m).toLocaleString('en-IN')} delivered</span>
                            {failed > 0 && <span className="camp-warn">{failed.toLocaleString('en-IN')} failed</span>}
                            {m.stats.email.queued > 0 && <span className="msg-muted">{m.stats.email.queued.toLocaleString('en-IN')} in queue</span>}
                          </span>
                        )}
                      </td>
                      <td className="camp-table__actions">
                        <div className="camp-actions">
                          <Link to={`/admin/messages/${m.id}`} className="icon-btn" aria-label={`View “${m.title}”`} title="View details">
                            {m.status === 'sent' ? <CheckCheck size={16} /> : <Eye size={16} />}
                          </Link>
                          {isEditable(m.status) && (
                            <Link to={`/admin/messages/${m.id}/edit`} className="icon-btn" aria-label={`Edit “${m.title}”`} title="Edit">
                              <Pencil size={16} />
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/admin/messages?${queryFor({ page: p })}`} />
        </>
      )}
    </AccountPanel>
  );
}
