import type { CodReviewAction, CodRiskDetails, CodRiskLevel, CodSignalCategory, ContactAttemptResult, ContactChannel } from '@shopsphere/shared';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Loader2,
  NotebookPen,
  PhoneCall,
  RefreshCw,
  ShieldQuestion,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { codRiskApi } from '../../api/codRiskApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { ACTION_LABELS, CATEGORY_LABELS, CATEGORY_MAX, CONTACT_LABELS, HISTORY_LABELS, LEVEL_LABELS, LevelBadge, StatusBadge, percent, when } from './codRiskUi.tsx';

// Admin > COD risk > one order: why it scored what it did, the customer's history, calls made, and the review actions.
// Reject, false positive and override need a reason. The customer never sees any of this, only polite requests.

type Act = CodReviewAction;
const ACTIONS: Record<Act, { title: string; label: string; hint: string; min: number; tone: 'primary' | 'danger' | 'ghost' }> = {
  approve: { title: 'Approve the COD order', label: 'Approve', hint: 'Optional internal note. The order is released and the customer is told it is confirmed.', min: 0, tone: 'primary' },
  reject: {
    title: 'Reject the COD order',
    label: 'Reject and cancel',
    hint: 'Internal reason (at least 5 characters). The order is cancelled, stock returns, and the customer is told politely that it couldn’t be confirmed.',
    min: 5,
    tone: 'danger',
  },
  request_phone_verification: { title: 'Ask for phone verification', label: 'Request code', hint: 'Optional internal note. The customer is asked to verify their phone with a code; the order waits.', min: 0, tone: 'primary' },
  request_confirmation: { title: 'Ask the customer to confirm', label: 'Request confirmation', hint: 'Optional internal note. The customer is asked to confirm the order; it waits until they do.', min: 0, tone: 'primary' },
  false_positive: { title: 'Mark as false positive', label: 'False positive', hint: 'Why the flag was wrong (at least 5 characters). The order is released.', min: 5, tone: 'ghost' },
  note: { title: 'Add an internal note', label: 'Add note', hint: 'Only admins see notes.', min: 1, tone: 'primary' },
  override: { title: 'Override the risk level', label: 'Set level', hint: 'Why (at least 5 characters). The level decides what the customer is asked to do.', min: 5, tone: 'primary' },
};
const LEVELS: CodRiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

function ReviewDialog({ action, busy, error, onSubmit, onCancel }: { action: Act; busy: boolean; error: string; onSubmit: (note: string, level?: CodRiskLevel) => void; onCancel: () => void }) {
  const a = ACTIONS[action];
  const [note, setNote] = useState('');
  const [level, setLevel] = useState<CodRiskLevel>('MEDIUM');
  const titleId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  const tooShort = note.trim().length < a.min;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!tooShort) onSubmit(note.trim(), action === 'override' ? level : undefined);
  };
  return (
    <div className="mod-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <form className="mod-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <header>
          <h3 id={titleId}>{a.title}</h3>
          <button type="button" className="mod-icon-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        {action === 'override' && (
          <label className="mod-field">
            <span>New risk level</span>
            <select value={level} onChange={(e) => setLevel(e.target.value as CodRiskLevel)}>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="mod-field">
          <span>
            {a.min ? 'Reason' : 'Note'} {a.min > 0 && <em aria-hidden="true">*</em>}
          </span>
          <textarea ref={box} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} required={a.min > 0} aria-describedby={`${titleId}-hint`} />
          <small id={`${titleId}-hint`}>{a.hint}</small>
        </label>
        {error && (
          <p className="mod-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={`btn ${a.tone === 'danger' ? 'btn--danger' : a.tone === 'ghost' ? 'btn--ghost' : 'btn--primary'}`} disabled={busy || tooShort}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} {a.label}
          </button>
        </footer>
      </form>
    </div>
  );
}

const RESULTS = Object.keys(CONTACT_LABELS) as ContactAttemptResult[];

function ContactForm({ busy, error, onSubmit }: { busy: boolean; error: string; onSubmit: (result: ContactAttemptResult, channel: ContactChannel, note: string) => void }) {
  const [result, setResult] = useState<ContactAttemptResult>('ANSWERED');
  const [channel, setChannel] = useState<ContactChannel>('call');
  const [note, setNote] = useState('');
  return (
    <form
      className="cod-contact-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(result, channel, note.trim());
        setNote('');
      }}
    >
      <label className="mod-field">
        <span>Result</span>
        <select value={result} onChange={(e) => setResult(e.target.value as ContactAttemptResult)} disabled={busy}>
          {RESULTS.map((r) => (
            <option key={r} value={r}>
              {CONTACT_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="mod-field">
        <span>Channel</span>
        <select value={channel} onChange={(e) => setChannel(e.target.value as ContactChannel)} disabled={busy}>
          <option value="call">Phone call</option>
          <option value="sms">SMS</option>
          <option value="whatsapp">WhatsApp</option>
        </select>
      </label>
      <label className="mod-field cod-contact-form__note">
        <span>Note (optional)</span>
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} disabled={busy} placeholder="For example: will be home after 6 pm" />
      </label>
      <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
        {busy ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <PhoneCall size={14} aria-hidden="true" />} Log attempt
      </button>
      {error && (
        <p className="mod-error" role="alert">
          {error}
        </p>
      )}
      <p className="pa-muted pa-small">One missed call is never held against a customer: unreachability counts only after repeated failed attempts.</p>
    </form>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mod-dl__row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

export default function CodRiskReview({ assessmentId, onBack, onChanged }: { assessmentId: string; onBack: () => void; onChanged: () => void }) {
  const { notify } = useShop();
  const [details, setDetails] = useState<CodRiskDetails | null>(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState<Act | null>(null);
  const [busy, setBusy] = useState<'review' | 'contact' | 'reanalyze' | 'reconcile' | null>(null);
  const [actionError, setActionError] = useState('');
  const [contactError, setContactError] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) =>
      codRiskApi
        .detail(assessmentId, signal)
        .then((res) => {
          setDetails(res.details);
          setError('');
        })
        .catch((err) => {
          if (!signal?.aborted) setError(readApiError(err).message);
        }),
    [assessmentId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const review = async (note: string, overrideLevel?: CodRiskLevel) => {
    if (!action) return;
    setBusy('review');
    setActionError('');
    try {
      const res = await codRiskApi.review(assessmentId, { action, ...(note && { note }), ...(overrideLevel && { overrideLevel }) });
      setDetails(res.details);
      notify(res.message, { title: 'COD risk updated', variant: 'success' });
      setAction(null);
      onChanged();
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const logContact = async (result: ContactAttemptResult, channel: ContactChannel, note: string) => {
    if (!details?.assessment.orderId) return;
    setBusy('contact');
    setContactError('');
    try {
      const res = await codRiskApi.logContact({ orderId: details.assessment.orderId, result, channel, ...(note && { note }) });
      setDetails(res.details);
      notify(`${CONTACT_LABELS[result]} logged. Analyse the order again to include it in the score.`, { title: 'Contact attempt logged', variant: 'info' });
      onChanged();
    } catch (err) {
      setContactError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const reanalyze = async () => {
    if (!details?.assessment.orderId) return;
    setBusy('reanalyze');
    try {
      await codRiskApi.reanalyze(details.assessment.orderId);
      await load();
      notify('The order was scored again with the latest information.', { title: 'Analysed again', variant: 'success' });
      onChanged();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t analyse the order', variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const reconcile = async () => {
    if (!details) return;
    setBusy('reconcile');
    try {
      await codRiskApi.reconcile(details.assessment.customerId);
      await load();
      notify('The customer’s history was recounted from their orders.', { title: 'Profile reconciled', variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t reconcile the profile', variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const a = details?.assessment;
  const p = details?.profile;
  const closed = a ? ['cancelled', 'delivered', 'deleted'].includes(a.orderStatus) : true;
  const categories = Object.keys(CATEGORY_LABELS) as CodSignalCategory[];

  return (
    <section className="mod-review cod-detail" aria-labelledby="cod-detail-title">
      <div className="mod-review__top">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to the list
        </button>
        {a?.orderId && (
          <Link to={`/admin/orders?order=${a.orderId}`} className="btn btn--ghost btn--sm">
            <ExternalLink size={14} aria-hidden="true" /> Open the order
          </Link>
        )}
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : !a || !details ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : (
        <>
          <div className="mod-review__head">
            <div>
              <h3 id="cod-detail-title">Order #{a.orderNumber}</h3>
              <p className="pa-muted">
                {a.customer ? `${a.customer.name} · ${a.customer.email}` : 'Deleted account'} · {formatPrice(a.orderTotal)} · {details.delivery.city || '—'} · {details.delivery.phoneMasked}
              </p>
            </div>
            <div className="mod-review__state">
              <LevelBadge level={a.riskLevel} score={a.riskScore} />
              <StatusBadge status={a.riskStatus} />
              <span className="mod-chip">Order: {a.orderStatus}</span>
            </div>
          </div>

          {a.override && (
            <p className="mod-note">
              <SlidersHorizontal size={14} aria-hidden="true" /> Level overridden to {LEVEL_LABELS[a.override.level]} on {when(a.override.at)}: {a.override.reason}
            </p>
          )}

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>Score breakdown</h4>
              <ul className="cod-bars">
                {categories.map((c) => {
                  const value = a.breakdown[c] ?? 0;
                  return (
                    <li key={c}>
                      <span>{CATEGORY_LABELS[c]}</span>
                      <span className="pa-bars__track" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, (value / CATEGORY_MAX[c]) * 100)}%` }} />
                      </span>
                      <strong>
                        {value}
                        <small>/{CATEGORY_MAX[c]}</small>
                      </strong>
                    </li>
                  );
                })}
              </ul>
              <h4>Why</h4>
              <ul className="pa-reasons">
                {a.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
            <div className="mod-card">
              <h4>Assessment</h4>
              <dl className="mod-dl">
                <Row label="Recommended">{ACTION_LABELS[a.recommendedAction]}</Row>
                <Row label="Phone code">
                  {a.phoneVerified ? 'Verified' : details.phoneVerification?.locked ? 'Locked after wrong codes' : details.phoneVerification ? `${details.phoneVerification.sentCount} sent` : 'Not asked'}
                </Row>
                <Row label="Wrong codes">{a.otpFailures}</Row>
                <Row label="Confirmation">{a.confirmationRequested ? (a.confirmedAt ? `Confirmed ${when(a.confirmedAt)}` : 'Requested') : 'Not asked'}</Row>
                <Row label="Analysed">
                  {a.analysisCount} {a.analysisCount === 1 ? 'time' : 'times'} · {when(a.updatedAt)}
                </Row>
                <Row label="Reviewed">{a.reviewedBy ? `${a.reviewedBy.name} · ${when(a.reviewedAt)}` : '—'}</Row>
              </dl>
              <button type="button" className="btn btn--ghost btn--sm" onClick={reanalyze} disabled={Boolean(busy) || closed}>
                {busy === 'reanalyze' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} Analyse again
              </button>
            </div>
          </div>

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>Customer history</h4>
              {p ? (
                <>
                  <dl className="mod-dl">
                    <Row label="COD orders">
                      {p.totalCodOrders} · {p.deliveredOrders} delivered
                    </Row>
                    <Row label="Cancelled by customer">
                      {p.customerCancellations} ({percent(p.cancellationRate)}) · {p.cancellationsLast7Days} in 7 days · {p.quickCancellations} quick
                    </Row>
                    <Row label="Failed deliveries">
                      {p.failedDeliveriesCustomer} customer · {p.failedDeliveriesOther} courier / outside
                    </Row>
                    <Row label="Calls">
                      {p.contactAttempts} · {p.answeredAttempts} reached · {p.unreachableAttempts} not
                    </Row>
                    <Row label="Wrong codes">{p.otpFailures}</Row>
                    <Row label="Member since">{p.customer ? when(p.customer.memberSince) : '—'}</Row>
                    <Row label="Recounted">{when(p.reconciledAt)}</Row>
                  </dl>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={reconcile} disabled={Boolean(busy)}>
                    {busy === 'reconcile' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <ClipboardCheck size={14} aria-hidden="true" />} Reconcile from orders
                  </button>
                </>
              ) : (
                <p className="pa-muted">No profile yet.</p>
              )}
            </div>
            <div className="mod-card">
              <h4>Contact attempts</h4>
              {!closed && <ContactForm busy={busy === 'contact'} error={contactError} onSubmit={logContact} />}
              {details.contactAttempts.length === 0 ? (
                <p className="pa-muted">No calls logged for this order.</p>
              ) : (
                <ul className="pa-notes">
                  {details.contactAttempts.map((c) => (
                    <li key={c.id}>
                      <p>
                        <strong>{CONTACT_LABELS[c.result]}</strong> · {c.channel}
                        {c.note && ` · ${c.note}`}
                      </p>
                      <small>
                        {c.by?.name ?? 'Staff'} · {when(c.at)}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mod-card">
            <h4>History</h4>
            {details.history.length === 0 ? (
              <p className="pa-muted">No decisions yet.</p>
            ) : (
              <ul className="pa-notes">
                {details.history.map((h, i) => (
                  <li key={`${h.at}-${i}`}>
                    <p>
                      <strong>{HISTORY_LABELS[h.action]}</strong>
                      {h.overrideLevel && ` to ${LEVEL_LABELS[h.overrideLevel]}`}
                      {h.previousStatus !== h.newStatus && ` · ${h.previousStatus.replace(/_/g, ' ').toLowerCase()} → ${h.newStatus.replace(/_/g, ' ').toLowerCase()}`}
                      {h.note && ` · ${h.note}`}
                    </p>
                    <small>
                      {h.by?.name ?? 'Customer / system'} · {when(h.at)}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mod-actions" role="group" aria-label="Review actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setAction('approve')} disabled={Boolean(busy) || closed || a.riskStatus === 'APPROVED'}>
              <CheckCircle2 size={14} aria-hidden="true" /> Approve
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('request_phone_verification')} disabled={Boolean(busy) || closed}>
              <ShieldQuestion size={14} aria-hidden="true" /> Request phone code
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('request_confirmation')} disabled={Boolean(busy) || closed}>
              <ClipboardCheck size={14} aria-hidden="true" /> Request confirmation
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('override')} disabled={Boolean(busy) || closed}>
              <SlidersHorizontal size={14} aria-hidden="true" /> Override level
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('false_positive')} disabled={Boolean(busy) || a.riskStatus === 'FALSE_POSITIVE'}>
              <XCircle size={14} aria-hidden="true" /> False positive
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('note')} disabled={Boolean(busy)}>
              <NotebookPen size={14} aria-hidden="true" /> Add note
            </button>
            <button type="button" className="btn btn--danger btn--sm" onClick={() => setAction('reject')} disabled={Boolean(busy) || closed || a.riskStatus === 'REJECTED'}>
              <Ban size={14} aria-hidden="true" /> Reject
            </button>
          </div>
          <p className="pa-muted pa-small">Nobody is blacklisted: rejecting cancels this order only. Customers never see scores or reasons.</p>
        </>
      )}

      {action && <ReviewDialog key={action} action={action} busy={busy === 'review'} error={actionError} onSubmit={review} onCancel={() => setAction(null)} />}
    </section>
  );
}
