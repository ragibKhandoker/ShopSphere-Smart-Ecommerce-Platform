import { CircleCheck, CircleX, PackageCheck } from 'lucide-react';
import { useState } from 'react';
import type { AnswerReturnInput, OrderReturn, SellerReturn } from '../../types/returns.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

type Decision = AnswerReturnInput['decision'];

interface ReturnActionsProps {
  r: OrderReturn | SellerReturn;
  /** Sends the answer; throws the API error. */
  answer: (input: AnswerReturnInput) => Promise<void>;
}

const TITLES: Record<Decision, string> = { approve: 'Approve this return?', reject: 'Reject this return?', complete: 'Did the items come back?' };
const MESSAGES: Record<Decision, string> = {
  approve: 'The customer is told to send the items back. Nothing is refunded until you mark them received.',
  reject: 'The customer keeps the items and sees your reason. This can’t be undone.',
  complete: 'The items are marked returned and ShopSphere refunds the customer: their price, less their share of any coupon.',
};

/** Approve, reject or receive one return: for the seller of the package, or ShopSphere. */
export default function ReturnActions({ r, answer }: ReturnActionsProps) {
  const [open, setOpen] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (r.status !== 'requested' && r.status !== 'approved') return null;
  const worth = r.items.reduce((n, i) => n + i.price * i.quantity, 0);
  const units = r.items.reduce((n, i) => n + i.quantity, 0);

  const start = (d: Decision) => {
    setNote('');
    setRestock(true);
    setError('');
    setOpen(d);
  };
  const confirm = async () => {
    if (!open) return;
    setBusy(true);
    setError('');
    try {
      await answer({ decision: open, ...(note.trim() && { note: note.trim() }), ...(open === 'complete' && { restock }) });
      setOpen(null);
    } catch (err) {
      const { message, fields } = readApiError(err);
      setError(fields.note ?? fields.restock ?? message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="return-buttons">
      {r.status === 'requested' && (
        <button type="button" className="btn btn--primary btn--sm" onClick={() => start('approve')}>
          <CircleCheck size={15} aria-hidden="true" /> Approve
        </button>
      )}
      {r.status === 'approved' && (
        <button type="button" className="btn btn--primary btn--sm" onClick={() => start('complete')}>
          <PackageCheck size={15} aria-hidden="true" /> Mark received
        </button>
      )}
      <button type="button" className="btn btn--ghost btn--sm admin-table__cancel" onClick={() => start('reject')}>
        <CircleX size={15} aria-hidden="true" /> Reject
      </button>

      <ConfirmDialog
        open={open !== null}
        tone={open === 'reject' ? 'danger' : 'primary'}
        title={open ? TITLES[open] : ''}
        message={open ? MESSAGES[open] : ''}
        confirmLabel={open === 'approve' ? 'Approve return' : open === 'reject' ? 'Reject return' : 'Items received'}
        cancelLabel="Back"
        busy={busy}
        confirmDisabled={open === 'reject' && !note.trim()}
        onConfirm={confirm}
        onCancel={() => setOpen(null)}
      >
        <div className="so-dialog">
          <p className="cancel-sum">
            <span>
              {units} {units === 1 ? 'item' : 'items'} · {formatPrice(worth)}
            </span>
          </p>
          {open === 'complete' && (
            <label className="return-restock">
              <input type="checkbox" checked={restock} disabled={busy} onChange={(e) => setRestock(e.target.checked)} />
              <span>
                <strong>Put them back in stock</strong>
                <small>Untick it when an item came back damaged and can’t be sold again.</small>
              </span>
            </label>
          )}
          <label className="pf-field">
            <span className="pf-field__label">
              {open === 'reject' ? 'Reason' : 'Note'} {open !== 'reject' && <span className="field__optional">(optional)</span>}
            </span>
            <textarea rows={2} maxLength={500} value={note} disabled={busy} required={open === 'reject'} onChange={(e) => setNote(e.target.value)} />
            <span className="pf-field__hint">The customer sees this.</span>
          </label>
          {error && (
            <span className="field__error" role="alert">
              {error}
            </span>
          )}
        </div>
      </ConfirmDialog>
    </span>
  );
}
