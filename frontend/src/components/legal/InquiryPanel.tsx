import type { InquiryDetails, InquiryStatus } from '@shopsphere/shared';
import { AlertCircle, CheckCircle2, Loader2, Lock, Mail, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { adminContactApi } from '../../api/contactApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUSES, INQUIRY_STATUS_LABELS } from '../../utils/legal.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

interface Props {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}

/** One inquiry in a panel at the side (docs/LEGAL_PAGES.md): the message, its status, and the admins' notes. */
export default function InquiryPanel({ id, onClose, onChanged }: Props) {
  const { notify } = useShop();
  const ref = useRef<HTMLDialogElement>(null);
  const [inquiry, setInquiry] = useState<InquiryDetails | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'status' | 'note' | null>(null);

  useEffect(() => {
    ref.current?.showModal();
    let alive = true;
    adminContactApi
      .get(id)
      .then((res) => alive && setInquiry(res.inquiry))
      .catch((err) => alive && setError(readApiError(err).message));
    return () => {
      alive = false;
    };
  }, [id]);

  const setStatus = async (status: InquiryStatus) => {
    setBusy('status');
    try {
      setInquiry((await adminContactApi.setStatus(id, status)).inquiry);
      notify(`Set to “${INQUIRY_STATUS_LABELS[status]}”`, { variant: 'success' });
      onChanged();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const addNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy('note');
    try {
      setInquiry((await adminContactApi.addNote(id, note)).inquiry);
      setNote('');
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const reply = inquiry && `mailto:${encodeURIComponent(inquiry.email)}?subject=${encodeURIComponent(`Re: ${inquiry.subject} [${inquiry.reference}]`)}`;
  const done = inquiry?.status === 'resolved' || inquiry?.status === 'closed';

  return (
    <dialog className="inquiry" ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-labelledby="inquiry-title">
      <div className="inquiry__inner">
        <header>
          <div>
            <span className="hlp-admin-slug">{inquiry?.reference ?? 'Inquiry'}</span>
            <h2 id="inquiry-title">{inquiry?.subject ?? 'Loading…'}</h2>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => ref.current?.close()} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        {error && (
          <div className="hlp-admin-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {!inquiry && !error && (
          <div className="hlp-admin-skeleton" aria-busy="true">
            <span />
            <span />
            <span />
          </div>
        )}
        {inquiry && (
          <>
            <dl className="inquiry__facts">
              <div>
                <dt>From</dt>
                <dd>
                  {inquiry.name}
                  <small>{inquiry.email}</small>
                </dd>
              </div>
              <div>
                <dt>Account</dt>
                <dd>{inquiry.user ? <Link to={`/admin/users/${inquiry.user.id}`}>{inquiry.user.name || 'View account'}</Link> : 'Not signed in: the address isn’t verified'}</dd>
              </div>
              <div>
                <dt>Category</dt>
                <dd>{INQUIRY_CATEGORY_LABELS[inquiry.category]}</dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>{formatDateTime(inquiry.createdAt)}</dd>
              </div>
            </dl>

            <p className="inquiry__message">{inquiry.message}</p>

            <div className="inquiry__actions">
              <a href={reply ?? undefined} className="btn btn--primary btn--sm">
                <Mail size={15} aria-hidden="true" /> Reply by email
              </a>
              {!done && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStatus('resolved')} disabled={busy !== null}>
                  <CheckCircle2 size={15} aria-hidden="true" /> Mark as resolved
                </button>
              )}
              <label>
                <span className="sr-only">Status</span>
                <select value={inquiry.status} onChange={(e) => setStatus(e.target.value as InquiryStatus)} disabled={busy !== null}>
                  {INQUIRY_STATUSES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <section className="inquiry__notes">
              <h3>
                <Lock size={15} aria-hidden="true" /> Internal notes
              </h3>
              <p className="hlp-muted">Only admins see these.</p>
              {inquiry.notes.length > 0 && (
                <ul>
                  {inquiry.notes.map((n) => (
                    <li key={n.id}>
                      <p>{n.text}</p>
                      <small>
                        {n.author?.name ?? 'Former admin'}, {formatDateTime(n.at)}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
              <form className="hlp-field" onSubmit={addNote}>
                <textarea className="lgl-short" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" aria-label="New internal note" />
                <button type="submit" className="btn btn--ghost btn--sm" disabled={busy !== null || !note.trim()}>
                  {busy === 'note' && <Loader2 size={15} className="spin" aria-hidden="true" />} Add note
                </button>
              </form>
            </section>

            <section className="inquiry__history">
              <h3>History</h3>
              <ol>
                {inquiry.history.map((h, i) => (
                  <li key={i}>
                    <b>{INQUIRY_STATUS_LABELS[h.status]}</b> {formatDateTime(h.at)}
                    {h.by && `, ${h.by.name}`}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
