import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Bold,
  CalendarClock,
  Italic,
  Link2,
  List,
  Loader2,
  Mail,
  Save,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminMessageApi } from '../../api/adminMessageApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import ProductField from '../../components/common/ProductField.tsx';
import MessageContent from '../../components/messages/MessageContent.tsx';
import NotificationIcon from '../../components/notifications/NotificationIcon.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminMessage, MessageRole, MessageSegment, MessageUserOption, RecipientPreview } from '../../types/adminMessage.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import {
  audienceOf,
  audienceText,
  CATEGORY_LABELS,
  CATEGORY_SETTING,
  checkForm,
  CONTENT_MAX,
  dhakaTime,
  EDITABLE_CATEGORIES,
  EMPTY_FORM,
  errorsFromServer,
  formOf,
  fromDhakaInput,
  isEditable,
  isPromotional,
  LARGE_AUDIENCE,
  MAX_PICKED,
  requestOf,
  ROLE_LABELS,
  SEGMENT_LABELS,
  STATUS_LABELS,
  SUBJECT_MAX,
  TITLE_MAX,
  toDhakaInput,
  type EditableCategory,
  type FormErrors,
  type MessageForm,
} from '../../utils/adminMessages.ts';
import { snippet, withoutTags } from '../../utils/messageFormat.ts';

const AUDIENCES: { value: MessageForm['audienceType']; label: string; hint: string }[] = [
  { value: 'all', label: 'Everyone', hint: 'All customers and sellers' },
  { value: 'roles', label: 'By role', hint: 'Customers, sellers or admins' },
  { value: 'segment', label: 'A group', hint: 'e.g. recent buyers' },
  { value: 'users', label: 'Selected accounts', hint: `Up to ${MAX_PICKED}, picked one by one` },
];
const ROLES = Object.keys(ROLE_LABELS) as MessageRole[];
const SEGMENTS = Object.keys(SEGMENT_LABELS) as MessageSegment[];

type PreviewTab = 'inApp' | 'email' | 'page';

const n = (v: number) => v.toLocaleString('en-IN');

/** The next full hour, at least 15 minutes ahead, as the default time to schedule. */
const nextHour = () => {
  const t = new Date(Date.now() + 15 * 60_000);
  t.setUTCMinutes(0, 0, 0);
  return toDhakaInput(new Date(t.getTime() + 3_600_000).toISOString());
};

// /admin/messages/new and /admin/messages/:id/edit: write a message, choose its recipients and channels, preview it,
// then save it as a draft, schedule it or send it now (docs/ADMIN_MESSAGES.md).
export default function AdminMessageFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { notify } = useShop();

  const [form, setForm] = useState<MessageForm>(EMPTY_FORM);
  const [loaded, setLoaded] = useState<AdminMessage | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'send' | 'schedule'>('');
  const [tab, setTab] = useState<PreviewTab>('inApp');
  const [dialog, setDialog] = useState<'' | 'send' | 'schedule'>('');
  const [understood, setUnderstood] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    document.title = `${id ? 'Edit message' : 'New message'} | Admin`;
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let live = true;
    (async () => {
      try {
        const { message } = await adminMessageApi.get(id);
        if (!live) return;
        setLoaded(message);
        setForm(formOf(message));
        if (message.scheduledAt) setScheduleAt(toDhakaInput(message.scheduledAt));
      } catch (err) {
        if (live) setLoadError(readApiError(err).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);

  const set = (changes: Partial<MessageForm>) => {
    setForm((f) => ({ ...f, ...changes }));
    setErrors((e) => {
      const next = { ...e };
      for (const key of Object.keys(changes)) {
        if (key === 'inApp' || key === 'email') delete next.channels;
        else if (['audienceType', 'roles', 'segment', 'users'].includes(key)) delete next.audience;
        else delete next[key as keyof FormErrors];
      }
      return next;
    });
  };

  // ---------- The editor's buttons: they only type the little formatting ----------

  const wrap = (before: string, after = before, placeholder = 'text') => {
    const el = contentRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const chosen = value.slice(a, b) || placeholder;
    const next = value.slice(0, a) + before + chosen + after + value.slice(b);
    set({ content: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + before.length, a + before.length + chosen.length);
    });
  };
  const listify = () => {
    const el = contentRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const start = value.lastIndexOf('\n', a - 1) + 1;
    const lines = value.slice(start, b).split('\n').map((l) => (l.startsWith('- ') ? l : `- ${l}`));
    set({ content: value.slice(0, start) + lines.join('\n') + value.slice(b) });
    requestAnimationFrame(() => el.focus());
  };

  // ---------- Recipients: worked out by the server as it will send ----------

  const [preview, setPreview] = useState<RecipientPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const audienceKey = JSON.stringify([audienceOf(form), form.category]);
  const audienceReady = form.audienceType === 'all' || (form.audienceType === 'roles' && form.roles.length > 0) || (form.audienceType === 'segment' && form.segment) || (form.audienceType === 'users' && form.users.length > 0);

  useEffect(() => {
    if (loading || !audienceReady) {
      setPreview(null);
      return;
    }
    let live = true;
    setPreviewing(true);
    setPreviewError('');
    const timer = setTimeout(async () => {
      try {
        const res = await adminMessageApi.preview({ audience: audienceOf(form), channels: { inApp: true, email: true }, category: form.category });
        if (live) setPreview(res.preview);
      } catch (err) {
        if (live) setPreviewError(readApiError(err).message);
      } finally {
        if (live) setPreviewing(false);
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // audienceKey stands for the audience and the category.
  }, [audienceKey, loading, audienceReady]);

  // ---------- Saving, sending, scheduling ----------

  const locked = loaded ? !isEditable(loaded.status) : false;

  const validate = () => {
    const found = checkForm(form);
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length) {
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], .field__error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return false;
    }
    return true;
  };

  /** Saves what is on screen; returns the message's id. */
  const save = async () => {
    const body = requestOf(form);
    const res = id ? await adminMessageApi.update(id, body) : await adminMessageApi.create(body);
    setLoaded(res.message);
    return res.message.id;
  };

  const fail = (err: unknown) => {
    const { message, fields } = readApiError(err);
    const mapped = errorsFromServer(fields);
    setErrors(mapped);
    setFormError(message);
    if (mapped.scheduledAt) return;
    setDialog('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const onSaveDraft = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !validate()) return;
    setBusy('save');
    try {
      const saved = await save();
      notify(loaded?.status === 'scheduled' ? 'Changes saved. It is still scheduled.' : 'You can send or schedule it whenever you are ready.', { title: 'Draft saved' });
      if (!id) navigate(`/admin/messages/${saved}/edit`, { replace: true });
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const openDialog = (which: 'send' | 'schedule') => {
    if (!validate()) return;
    if (which === 'schedule' && !scheduleAt) setScheduleAt(nextHour());
    setUnderstood(false);
    setDialog(which);
  };

  const onSend = async () => {
    if (busy) return;
    setBusy('send');
    try {
      const saved = await save();
      const res = await adminMessageApi.sendNow(saved);
      notify(res.notice, { title: 'Message is being sent' });
      navigate(`/admin/messages/${saved}`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const onSchedule = async () => {
    if (busy) return;
    const at = fromDhakaInput(scheduleAt);
    if (!at || Date.parse(at) <= Date.now() + 60_000) {
      setErrors((e) => ({ ...e, scheduledAt: 'Choose a time at least a minute from now' }));
      return;
    }
    setBusy('schedule');
    try {
      const saved = await save();
      await adminMessageApi.schedule(saved, at);
      notify(`It will be sent on ${dhakaTime(at)} (Bangladesh time).`, { title: 'Message scheduled' });
      navigate(`/admin/messages/${saved}`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  // ---------- Picking accounts ----------

  const [userQuery, setUserQuery] = useState('');
  const [found, setFound] = useState<MessageUserOption[]>([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const q = userQuery.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { users } = await adminMessageApi.searchUsers(q);
        if (live) setFound(users);
      } catch {
        if (live) setFound([]);
      } finally {
        if (live) setSearching(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [userQuery]);
  const pick = (u: MessageUserOption) => {
    if (form.users.some((p) => p.id === u.id) || form.users.length >= MAX_PICKED) return;
    set({ users: [...form.users, u] });
  };
  const unpick = (userId: string) => set({ users: form.users.filter((u) => u.id !== userId) });

  // ---------- Render ----------

  const disabled = Boolean(busy) || locked;
  const backTo = id ? `/admin/messages/${id}` : '/admin/messages';
  const title = id ? 'Edit message' : 'New message';
  const noticeType = isPromotional(form.category) ? 'promotion' : 'system_update';
  const shownTitle = form.title.trim() || 'Your title';
  const shownContent = withoutTags(form.content).trim() || 'Your message appears here. Use **bold**, *italic*, lists and [links](/shop).';
  const audienceLabel = audienceText(audienceOf(form), form.users.length);
  const large = (preview?.eligible ?? 0) >= LARGE_AUDIENCE;

  if (loading) {
    return (
      <AccountPanel title={title}>
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      </AccountPanel>
    );
  }
  if (loadError) {
    return (
      <AccountPanel title={title}>
        <div className="form-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" /> <span>{loadError}</span>
        </div>
        <Link to="/admin/messages" className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> All messages
        </Link>
      </AccountPanel>
    );
  }

  const summary = (
    <dl className="msg-summary__list">
      <div>
        <dt>To</dt>
        <dd>{audienceLabel}</dd>
      </div>
      <div>
        <dt>In-app</dt>
        <dd>{form.inApp ? (preview ? `${n(preview.inApp.reach)} accounts` : '…') : 'Off'}</dd>
      </div>
      <div>
        <dt>Email</dt>
        <dd>{form.email ? (preview ? `${n(preview.email.reach)} accounts` : '…') : 'Off'}</dd>
      </div>
      <div>
        <dt>Category</dt>
        <dd>{CATEGORY_LABELS[form.category]}</dd>
      </div>
    </dl>
  );

  return (
    <AccountPanel
      title={title}
      description="Write it once: it goes as an in-app notification, an email or both. People who switched this kind of message off in their settings don’t get it."
      action={
        <Link to={backTo} className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> Back
        </Link>
      }
    >
      {locked && loaded && (
        <div className="form-alert form-alert--tight" role="status">
          <AlertCircle size={16} aria-hidden="true" />
          <span>
            This message is {STATUS_LABELS[loaded.status].toLowerCase()}, so it can’t be changed. <Link to={`/admin/messages/${loaded.id}`}>See how it went</Link>.
          </span>
        </div>
      )}
      {loaded?.status === 'scheduled' && loaded.scheduledAt && (
        <div className="msg-note" role="status">
          <CalendarClock size={16} aria-hidden="true" /> Scheduled for <strong>{dhakaTime(loaded.scheduledAt)}</strong> (Bangladesh time). Saving keeps the schedule.
        </div>
      )}

      <div className="msg-layout">
        <form ref={formRef} className="product-form msg-form" onSubmit={onSaveDraft} noValidate aria-busy={Boolean(busy)}>
          {formError && (
            <div className="form-alert form-alert--tight" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
            </div>
          )}

          <section className="product-form__section">
            <h3>Message</h3>
            <div className="account-form__grid">
              <ProductField label="Title" error={errors.title} hint={`${form.title.length}/${TITLE_MAX} · the notification’s heading`}>
                <input value={form.title} onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} placeholder="e.g. Eid sale starts tonight" aria-invalid={Boolean(errors.title)} disabled={disabled} />
              </ProductField>
              <ProductField label="Category" hint={`Follows the “${CATEGORY_SETTING[form.category]}” setting`}>
                <select value={form.category} onChange={(e) => set({ category: e.target.value as EditableCategory })} disabled={disabled}>
                  {EDITABLE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </ProductField>
            </div>

            <div className={`pf-field msg-editor ${errors.content ? 'pf-field--error' : ''}`}>
              <label className="pf-field__label" htmlFor="msg-content">
                Message
              </label>
              <div className="msg-editor__box">
                <div className="msg-editor__tools" role="toolbar" aria-label="Formatting">
                  <button type="button" onClick={() => wrap('**')} disabled={disabled} title="Bold" aria-label="Bold">
                    <Bold size={15} />
                  </button>
                  <button type="button" onClick={() => wrap('*')} disabled={disabled} title="Italic" aria-label="Italic">
                    <Italic size={15} />
                  </button>
                  <button type="button" onClick={listify} disabled={disabled} title="List" aria-label="Bulleted list">
                    <List size={15} />
                  </button>
                  <button type="button" onClick={() => wrap('[', '](/shop)', 'link text')} disabled={disabled} title="Link" aria-label="Link">
                    <Link2 size={15} />
                  </button>
                  <span className="msg-editor__count">
                    {form.content.length}/{CONTENT_MAX}
                  </span>
                </div>
                <textarea
                  id="msg-content"
                  ref={contentRef}
                  value={form.content}
                  onChange={(e) => set({ content: e.target.value })}
                  maxLength={CONTENT_MAX}
                  rows={8}
                  placeholder={'Hello!\n\nOur Eid sale starts tonight:\n- Up to 40% off phones\n- Free delivery over ৳2,000'}
                  aria-invalid={Boolean(errors.content)}
                  aria-describedby="msg-content-help"
                  disabled={disabled}
                />
              </div>
              {errors.content ? (
                <span className="field__error" role="alert">
                  {errors.content}
                </span>
              ) : (
                <span className="pf-field__hint" id="msg-content-help">
                  **bold**, *italic*, a line starting with “- ” for a list, [text](/page or https://…) for a link. HTML isn’t allowed and is removed.
                </span>
              )}
            </div>

            <label className="pf-toggle">
              <input type="checkbox" checked={form.withCta} onChange={(e) => set({ withCta: e.target.checked })} disabled={disabled} />
              <span>
                <b>Add a button</b>
                <small>Under the message, in the email and on the message page.</small>
              </span>
            </label>
            {form.withCta && (
              <div className="account-form__grid">
                <ProductField label="Button text" error={errors.ctaLabel}>
                  <input value={form.ctaLabel} onChange={(e) => set({ ctaLabel: e.target.value })} maxLength={40} placeholder="Shop the sale" aria-invalid={Boolean(errors.ctaLabel)} disabled={disabled} />
                </ProductField>
                <ProductField label="Button link" error={errors.ctaLink} hint="A page of this site (/shop) or an https:// address">
                  <input value={form.ctaLink} onChange={(e) => set({ ctaLink: e.target.value })} maxLength={300} placeholder="/shop?sale=eid" spellCheck={false} aria-invalid={Boolean(errors.ctaLink)} disabled={disabled} />
                </ProductField>
              </div>
            )}
          </section>

          <section className="product-form__section">
            <h3>Channels</h3>
            <div className="msg-channel-picks">
              <label className={`msg-pick ${form.inApp ? 'is-active' : ''}`}>
                <input type="checkbox" checked={form.inApp} onChange={(e) => set({ inApp: e.target.checked })} disabled={disabled} />
                <Bell size={18} aria-hidden="true" />
                <span>
                  <b>In-app notification</b>
                  <small>In the bell and the notification history; live for people online.</small>
                </span>
              </label>
              <label className={`msg-pick ${form.email ? 'is-active' : ''}`}>
                <input type="checkbox" checked={form.email} onChange={(e) => set({ email: e.target.checked })} disabled={disabled} />
                <Mail size={18} aria-hidden="true" />
                <span>
                  <b>Email</b>
                  <small>To confirmed addresses only, through the email queue.</small>
                </span>
              </label>
            </div>
            {errors.channels && (
              <p className="field__error" role="alert">
                {errors.channels}
              </p>
            )}
            {form.email && (
              <ProductField label="Email subject" optional error={errors.subject} hint={`${form.subject.length}/${SUBJECT_MAX} · the title when left empty`}>
                <input value={form.subject} onChange={(e) => set({ subject: e.target.value })} maxLength={SUBJECT_MAX} placeholder={form.title || 'Our Eid sale starts tonight'} aria-invalid={Boolean(errors.subject)} disabled={disabled} />
              </ProductField>
            )}
          </section>

          <section className="product-form__section">
            <h3>Recipients</h3>
            <fieldset className="msg-audience" disabled={disabled}>
              <legend className="sr-only">Send to</legend>
              {AUDIENCES.map((a) => (
                <label key={a.value} className={`msg-pick ${form.audienceType === a.value ? 'is-active' : ''}`}>
                  <input type="radio" name="audience" checked={form.audienceType === a.value} onChange={() => set({ audienceType: a.value })} />
                  <span>
                    <b>{a.label}</b>
                    <small>{a.hint}</small>
                  </span>
                </label>
              ))}
            </fieldset>

            {form.audienceType === 'roles' && (
              <div className="admin-filters msg-roles" role="group" aria-label="Roles">
                {ROLES.map((r) => {
                  const on = form.roles.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={on}
                      className={on ? 'is-active' : ''}
                      disabled={disabled}
                      onClick={() => set({ roles: on ? form.roles.filter((x) => x !== r) : [...form.roles, r] })}
                    >
                      {ROLE_LABELS[r]}
                    </button>
                  );
                })}
              </div>
            )}

            {form.audienceType === 'segment' && (
              <div className="msg-segments" role="radiogroup" aria-label="Group">
                {SEGMENTS.map((s) => (
                  <label key={s} className={`msg-segment ${form.segment === s ? 'is-active' : ''}`}>
                    <input type="radio" name="segment" checked={form.segment === s} onChange={() => set({ segment: s })} disabled={disabled} />
                    <span>
                      <b>{SEGMENT_LABELS[s].label}</b>
                      <small>{SEGMENT_LABELS[s].hint}</small>
                    </span>
                  </label>
                ))}
              </div>
            )}

            {form.audienceType === 'users' && (
              <div className="msg-picker">
                <div className="seller-search msg-picker__search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    type="search"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    placeholder="Search by name, email or account id"
                    aria-label="Search accounts"
                    maxLength={80}
                    disabled={disabled}
                  />
                  {searching && <Loader2 size={15} className="spin" aria-hidden="true" />}
                </div>
                {userQuery.trim().length >= 2 && (
                  <ul className="msg-picker__results" aria-label="Accounts found">
                    {found.length === 0 && !searching && <li className="msg-muted">No active account matches “{userQuery.trim()}”.</li>}
                    {found.map((u) => {
                      const chosen = form.users.some((p) => p.id === u.id);
                      return (
                        <li key={u.id}>
                          <span>
                            <b>{u.name}</b>
                            <small>
                              {u.email} · {ROLE_LABELS[u.role].replace(/s$/, '').toLowerCase()}
                            </small>
                          </span>
                          <button type="button" className="btn btn--ghost btn--sm" onClick={() => pick(u)} disabled={chosen || disabled}>
                            <UserPlus size={14} aria-hidden="true" /> {chosen ? 'Added' : 'Add'}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {form.users.length > 0 && (
                  <ul className="msg-chips" aria-label="Selected accounts">
                    {form.users.map((u) => (
                      <li key={u.id}>
                        <span title={u.email}>{u.name}</span>
                        <button type="button" aria-label={`Remove ${u.name}`} onClick={() => unpick(u.id)} disabled={disabled}>
                          <X size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="pf-field__hint">
                  {form.users.length}/{MAX_PICKED} selected. For more people, choose a role or a group.
                </p>
              </div>
            )}
            {errors.audience && (
              <p className="field__error" role="alert">
                {errors.audience}
              </p>
            )}
          </section>

          {!locked && (
            <div className="msg-actions">
              <button type="submit" className="btn btn--ghost" disabled={Boolean(busy)}>
                {busy === 'save' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                Save draft
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => openDialog('schedule')} disabled={Boolean(busy)}>
                <CalendarClock size={16} aria-hidden="true" /> {loaded?.status === 'scheduled' ? 'Change schedule' : 'Schedule'}
              </button>
              <button type="button" className="btn btn--primary" onClick={() => openDialog('send')} disabled={Boolean(busy) || preview?.eligible === 0}>
                {busy === 'send' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                Send now
              </button>
            </div>
          )}
        </form>

        <aside className="msg-side">
          <section className="msg-summary" aria-live="polite" aria-busy={previewing}>
            <h3>
              <Users size={16} aria-hidden="true" /> Who gets it
            </h3>
            {!audienceReady ? (
              <p className="msg-muted">Choose the recipients to see how many get it.</p>
            ) : previewError ? (
              <p className="field__error">{previewError}</p>
            ) : !preview ? (
              <div className="acc-skeleton-lines" aria-label="Counting">
                <span className="skeleton" />
                <span className="skeleton" />
              </div>
            ) : (
              <>
                <p className="msg-summary__total">
                  <strong>{n(preview.eligible)}</strong> {preview.eligible === 1 ? 'account' : 'accounts'} in “{audienceLabel}”
                  {previewing && <Loader2 size={14} className="spin" aria-hidden="true" />}
                </p>
                <ul className="msg-summary__channels">
                  <li className={form.inApp ? '' : 'is-off'}>
                    <Bell size={15} aria-hidden="true" />
                    <span>
                      <span>
                        <b>{form.inApp ? n(preview.inApp.reach) : 'Off'}</b> in-app
                      </span>
                      {form.inApp && preview.inApp.optedOut > 0 && <small>{n(preview.inApp.optedOut)} switched it off</small>}
                    </span>
                  </li>
                  <li className={form.email ? '' : 'is-off'}>
                    <Mail size={15} aria-hidden="true" />
                    <span>
                      <span>
                        <b>{form.email ? n(preview.email.reach) : 'Off'}</b> by email
                      </span>
                      {form.email && (preview.email.optedOut > 0 || preview.email.noVerifiedEmail > 0) && (
                        <small>
                          {[preview.email.optedOut > 0 && `${n(preview.email.optedOut)} switched it off`, preview.email.noVerifiedEmail > 0 && `${n(preview.email.noVerifiedEmail)} without a confirmed email`]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      )}
                    </span>
                  </li>
                </ul>
                {preview.excluded > 0 && (
                  <p className="msg-warn">
                    <AlertTriangle size={14} aria-hidden="true" /> {n(preview.excluded)} selected {preview.excluded === 1 ? 'account is' : 'accounts are'} blocked or closed and won’t get it.
                  </p>
                )}
                {preview.eligible === 0 && (
                  <p className="msg-warn">
                    <AlertTriangle size={14} aria-hidden="true" /> Nobody here can receive messages.
                  </p>
                )}
                {large && (
                  <p className="msg-warn">
                    <AlertTriangle size={14} aria-hidden="true" /> A large audience: check everything before sending.
                  </p>
                )}
                <p className="msg-muted msg-summary__setting">Decided by each person’s “{preview.preference}” setting.</p>
              </>
            )}
          </section>

          <section className="msg-preview">
            <div className="msg-preview__tabs" role="tablist" aria-label="Preview">
              {(
                [
                  ['inApp', 'Notification'],
                  ['email', 'Email'],
                  ['page', 'Message page'],
                ] as [PreviewTab, string][]
              ).map(([value, label]) => (
                <button key={value} type="button" role="tab" aria-selected={tab === value} className={tab === value ? 'is-active' : ''} onClick={() => setTab(value)}>
                  {label}
                </button>
              ))}
            </div>

            {tab === 'inApp' && (
              <div role="tabpanel" className="msg-preview__body">
                <div className="ntf-item is-unread">
                  <NotificationIcon type={noticeType} />
                  <div className="ntf-item__text">
                    <div className="ntf-item__head">
                      <strong className="ntf-item__open">{shownTitle}</strong>
                      <span className="ntf-item__new">New</span>
                    </div>
                    <p>{snippet(shownContent, 160)}</p>
                    <small>
                      <span className="ntf-item__category">{isPromotional(form.category) ? 'Promotions' : 'System Updates'}</span>
                      <span>Just now</span>
                    </small>
                  </div>
                </div>
                <p className="msg-muted">Opening it shows the whole message on its own page.</p>
              </div>
            )}

            {tab === 'email' && (
              <div role="tabpanel" className="msg-preview__body">
                <div className="msg-email">
                  <div className="msg-email__meta">
                    <span>
                      <b>Subject:</b> {form.subject.trim() || shownTitle}
                    </span>
                    <span>
                      <b>From:</b> ShopSphere
                    </span>
                  </div>
                  <div className="msg-email__card">
                    <div className="msg-email__brand">ShopSphere</div>
                    <span className="msg-email__label">{CATEGORY_LABELS[form.category]}</span>
                    <h4>{shownTitle}</h4>
                    <p>Hello Rahim,</p>
                    <MessageContent content={shownContent} />
                    {form.withCta && form.ctaLabel.trim() && <span className="msg-email__button">{form.ctaLabel.trim()}</span>}
                    <span className="msg-email__link">View this message on ShopSphere</span>
                    <small className="msg-email__foot">
                      {isPromotional(form.category) ? 'Unsubscribe from offers' : 'Change which emails you get'} · Notification settings
                    </small>
                  </div>
                </div>
                {!form.email && <p className="msg-muted">Email is off for this message.</p>}
              </div>
            )}

            {tab === 'page' && (
              <div role="tabpanel" className="msg-preview__body">
                <article className="msg-read msg-read--preview">
                  <span className="msg-read__label">{CATEGORY_LABELS[form.category]}</span>
                  <h4>{shownTitle}</h4>
                  <MessageContent content={shownContent} />
                  {form.withCta && form.ctaLabel.trim() && <span className="btn btn--primary btn--sm">{form.ctaLabel.trim()}</span>}
                </article>
              </div>
            )}
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={dialog === 'send'}
        tone="primary"
        title="Send this message now?"
        message={`“${form.title.trim()}” goes out right away and can’t be taken back.`}
        confirmLabel={busy === 'send' ? 'Sending…' : 'Send now'}
        busy={busy === 'send'}
        confirmDisabled={large && !understood}
        onCancel={() => setDialog('')}
        onConfirm={onSend}
      >
        {summary}
        {large && (
          <label className="msg-confirm-check">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>
              I understand this goes to <b>{n(preview?.eligible ?? 0)}</b> accounts.
            </span>
          </label>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'schedule'}
        tone="primary"
        title={loaded?.status === 'scheduled' ? 'Change the schedule' : 'Schedule this message'}
        message="It will be sent once, by the server, at the time below. Until then you can edit or cancel it."
        confirmLabel={busy === 'schedule' ? 'Scheduling…' : 'Schedule'}
        busy={busy === 'schedule'}
        confirmDisabled={!scheduleAt || (large && !understood)}
        onCancel={() => setDialog('')}
        onConfirm={onSchedule}
      >
        <label className={`pf-field ${errors.scheduledAt ? 'pf-field--error' : ''}`}>
          <span className="pf-field__label">Send on (Bangladesh time)</span>
          <input
            type="datetime-local"
            value={scheduleAt}
            min={toDhakaInput(new Date(Date.now() + 2 * 60_000).toISOString())}
            onChange={(e) => {
              setScheduleAt(e.target.value);
              setErrors((x) => ({ ...x, scheduledAt: undefined }));
            }}
            aria-invalid={Boolean(errors.scheduledAt)}
          />
          {errors.scheduledAt && (
            <span className="field__error" role="alert">
              {errors.scheduledAt}
            </span>
          )}
        </label>
        {summary}
        {large && (
          <label className="msg-confirm-check">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>
              I understand this goes to <b>{n(preview?.eligible ?? 0)}</b> accounts.
            </span>
          </label>
        )}
      </ConfirmDialog>
    </AccountPanel>
  );
}
