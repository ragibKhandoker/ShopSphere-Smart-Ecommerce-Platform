import { AlertCircle, Loader2, Megaphone, Send, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { announcementApi } from '../../api/announcementApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import ProductField from '../../components/common/ProductField.tsx';
import NotificationIcon from '../../components/notifications/NotificationIcon.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { Announcement, AnnouncementAudience, AnnouncementCategory, CreateAnnouncementRequest } from '../../types/notification.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const CATEGORIES: [AnnouncementCategory, string, string][] = [
  ['promotions', 'Promotion', 'An offer, a sale or a campaign'],
  ['system', 'System update', 'Maintenance, new features, policy changes'],
];
const AUDIENCES: [AnnouncementAudience, string][] = [
  ['everyone', 'Everyone'],
  ['customers', 'Customers'],
  ['sellers', 'Sellers'],
];
const AUDIENCE_LABEL = Object.fromEntries(AUDIENCES) as Record<AnnouncementAudience, string>;

const EMPTY: CreateAnnouncementRequest = { category: 'promotions', audience: 'everyone', title: '', message: '', link: '', email: false };

type Errors = Partial<Record<keyof CreateAnnouncementRequest, string>>;

/** The same rules as the server, so most mistakes show before sending. */
const check = ({ title, message, link = '' }: CreateAnnouncementRequest): Errors => {
  const errors: Errors = {};
  const markup = /[<>{}$]/;
  if (title.trim().length < 3) errors.title = 'Title must be 3–120 characters';
  else if (markup.test(title)) errors.title = 'Title contains invalid characters';
  if (message.trim().length < 10) errors.message = 'Message must be 10–400 characters';
  else if (markup.test(message)) errors.message = 'Message contains invalid characters';
  if (link.trim() && !/^\/(?![/\\])[\w\-./?=&%#~+]*$/.test(link.trim())) errors.link = 'The link must be a page of this site, like /shop or /category/phones';
  return errors;
};

// /admin/announcements: an offer or a notice about the site, sent as a notification to many accounts at once.
// They read it in their notification history, under Promotions or System Updates.
export default function AdminAnnouncementsPage() {
  const { notify } = useShop();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<{ announcements: Announcement[]; pages: number; total: number } | null>(null);
  const [historyError, setHistoryError] = useState('');

  const load = useCallback(async () => {
    setHistoryError('');
    try {
      const { announcements, pages, total } = await announcementApi.list(page);
      setHistory({ announcements, pages, total });
    } catch (err) {
      setHistoryError(readApiError(err).message);
    }
  }, [page]);

  useEffect(() => {
    document.title = 'Announcements | ShopSphere admin';
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const set = (changes: Partial<CreateAnnouncementRequest>) => {
    setForm((f) => ({ ...f, ...changes }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(changes)) delete next[key as keyof Errors];
      return next;
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = check(form);
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length === 0) setConfirming(true);
  };

  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      const { message } = await announcementApi.send({ ...form, title: form.title.trim(), message: form.message.trim(), link: form.link?.trim() });
      setForm(EMPTY);
      notify(message, { title: 'Announcement sent' });
      if (page === 1) load();
      else setPage(1);
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields as Errors);
      setFormError(message);
    } finally {
      setSending(false);
      setConfirming(false);
    }
  };

  const type = form.category === 'promotions' ? 'promotion' : 'system_update';

  return (
    <>
      <AccountPanel title="Announcements" description="Send an offer or a system update. It arrives as a notification, live for everyone who is online.">
        <div className="ann-layout">
          <form className="product-form ann-form" onSubmit={submit} noValidate aria-busy={sending}>
            {formError && (
              <div className="form-alert form-alert--tight" role="alert">
                <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
              </div>
            )}

            <fieldset className="promo-types promo-types--two" disabled={sending}>
              <legend className="pf-field__label">Type</legend>
              {CATEGORIES.map(([value, label, hint]) => (
                <label key={value} className="pf-toggle">
                  <input type="radio" name="category" checked={form.category === value} onChange={() => set({ category: value })} />
                  <span>
                    <b>{label}</b>
                    <small>{hint}</small>
                  </span>
                </label>
              ))}
            </fieldset>

            <fieldset className="ann-audience" disabled={sending}>
              <legend className="pf-field__label">Send to</legend>
              <div className="admin-filters" role="radiogroup" aria-label="Send to">
                {AUDIENCES.map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={form.audience === value} className={form.audience === value ? 'is-active' : ''} onClick={() => set({ audience: value })}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>

            <ProductField label="Title" error={errors.title} hint={`${form.title.length}/120`}>
              <input value={form.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} placeholder="e.g. Winter sale: up to 30% off" aria-invalid={Boolean(errors.title)} disabled={sending} />
            </ProductField>
            <ProductField label="Message" error={errors.message} hint={`${form.message.length}/400`}>
              <textarea
                value={form.message}
                onChange={(e) => set({ message: e.target.value })}
                maxLength={400}
                rows={4}
                placeholder="What should people know? Keep it short: the bell shows the first two lines."
                aria-invalid={Boolean(errors.message)}
                disabled={sending}
              />
            </ProductField>
            <ProductField label="Link" optional error={errors.link} hint="A page of this site, opened by the notification’s button. e.g. /shop or /category/phones">
              <input value={form.link} onChange={(e) => set({ link: e.target.value })} maxLength={200} placeholder="/shop" spellCheck={false} aria-invalid={Boolean(errors.link)} disabled={sending} />
            </ProductField>

            <label className="pf-toggle">
              <input type="checkbox" checked={Boolean(form.email)} onChange={(e) => set({ email: e.target.checked })} disabled={sending} />
              <span>
                <b>Also send by email</b>
                <small>To confirmed addresses of people who want these emails.</small>
              </span>
            </label>
            <p className="ann-form__who">
              {form.category === 'promotions'
                ? 'Only accounts that switched on Promotional offers get this, on the site and by email separately.'
                : 'Accounts that switched off Account updates don’t get this.'}
            </p>

            <div className="account-form__actions">
              <button type="submit" className="btn btn--primary" disabled={sending}>
                {sending ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                Send announcement
              </button>
            </div>
          </form>

          <aside className="ann-preview" aria-label="Preview">
            <span className="pf-field__label">Preview</span>
            <div className="ntf-item is-unread">
              <NotificationIcon type={type} />
              <div className="ntf-item__text">
                <div className="ntf-item__head">
                  <strong className="ntf-item__open">{form.title.trim() || 'Your title'}</strong>
                  <span className="ntf-item__new">New</span>
                </div>
                <p>{form.message.trim() || 'Your message appears here.'}</p>
                <small>
                  <span className="ntf-item__category">{form.category === 'promotions' ? 'Promotions' : 'System Updates'}</span>
                  <span>Just now</span>
                </small>
                {form.link?.trim() && <span className="btn btn--ghost btn--sm ntf-item__action">{form.category === 'promotions' ? 'View offer' : 'View details'}</span>}
              </div>
            </div>
          </aside>
        </div>
      </AccountPanel>

      <AccountPanel title="Sent announcements" description={history ? `${history.total} sent so far` : undefined}>
        {historyError && !history ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load the announcements"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {historyError}
          </EmptyState>
        ) : !history ? (
          <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : history.announcements.length === 0 ? (
          <EmptyState icon={<Megaphone size={26} />} title="No announcements yet">
            What you send appears here, with how many accounts got it.
          </EmptyState>
        ) : (
          <>
            <ul className="ann-history">
              {history.announcements.map((a) => (
                <li key={a.id}>
                  <NotificationIcon type={a.category === 'promotions' ? 'promotion' : 'system_update'} size={17} />
                  <div>
                    <strong>{a.title}</strong>
                    <p>{a.message}</p>
                    <small>
                      <span className="ntf-item__category">{a.category === 'promotions' ? 'Promotion' : 'System update'}</span>
                      <span>
                        <Users size={13} aria-hidden="true" /> {AUDIENCE_LABEL[a.audience]} · {a.recipients} {a.recipients === 1 ? 'account' : 'accounts'}
                        {a.emails > 0 && ` · ${a.emails} by email`}
                      </span>
                      <time dateTime={a.createdAt}>{formatDateTime(a.createdAt)}</time>
                      <span>by {a.sentBy}</span>
                      {a.link && <code>{a.link}</code>}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={page} pages={history.pages} disabled={false} onPage={setPage} />
          </>
        )}
      </AccountPanel>

      <ConfirmDialog
        open={confirming}
        tone="primary"
        title="Send this announcement?"
        message={`“${form.title.trim()}” will be sent to ${AUDIENCE_LABEL[form.audience].toLowerCase()} as a ${form.category === 'promotions' ? 'promotion' : 'system update'}${form.email ? ', also by email' : ''}. It can’t be taken back once sent.`}
        confirmLabel="Send now"
        busy={sending}
        onCancel={() => setConfirming(false)}
        onConfirm={send}
      />
    </>
  );
}
