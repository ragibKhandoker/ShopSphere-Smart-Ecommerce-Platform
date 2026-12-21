import { useState } from 'react';
import type { CancellationRecord, RefundInput } from '../../types/cancellation.ts';
import { NEXT_REFUND } from '../../utils/cancellation.ts';
import { formatPrice } from '../../utils/format.js';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

const CHOICES: Record<RefundInput['status'], { label: string; explain: string }> = {
  processing: { label: 'On its way', explain: 'You started the transfer, but the customer doesn’t have the money yet.' },
  refunded: { label: 'Sent back', explain: 'The money really was sent. This is final, and the customer gets an email.' },
  failed: { label: 'Failed', explain: 'The transfer didn’t work. You can try it again later.' },
};

interface RefundDialogProps {
  /** A cancellation or a return with its refund. null keeps it closed. Give it a new `key` each time it opens. */
  record: (Pick<CancellationRecord, 'refund' | 'customerName'> & { order: { orderNumber: string } }) | null;
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (input: RefundInput) => void;
  onCancel: () => void;
}

/** Records how far a refund is. The money itself is sent outside ShopSphere: there is no payment gateway yet. */
export default function RefundDialog({ record, errors, busy, onConfirm, onCancel }: RefundDialogProps) {
  const [chosen, setChosen] = useState<RefundInput['status'] | null>(null);
  const [reference, setReference] = useState('');
  const choices = record?.refund ? NEXT_REFUND[record.refund.status] : [];
  const status = chosen ?? choices[0];
  return (
    <ConfirmDialog
      open={Boolean(record && status)}
      tone="primary"
      title="Update the refund"
      message={record?.refund ? `${formatPrice(record.refund.amount)} for ${record.customerName}, order #${record.order.orderNumber}. ShopSphere doesn’t send the money itself: transfer it first, then record it here.` : ''}
      confirmLabel="Save"
      busy={busy}
      onConfirm={() => status && onConfirm({ status, ...(reference.trim() && { reference: reference.trim() }) })}
      onCancel={onCancel}
    >
      {status && (
        <div className="so-dialog">
          <fieldset className="refund-choices" disabled={busy}>
            <legend className="pf-field__label">How far is it?</legend>
            {choices.map((c) => (
              <label key={c} className={c === status ? 'is-chosen' : ''}>
                <input type="radio" name="refund" checked={c === status} onChange={() => setChosen(c)} />
                <span>
                  <strong>{CHOICES[c].label}</strong>
                  <small>{CHOICES[c].explain}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="pf-field">
            <span className="pf-field__label">
              Transfer number <span className="field__optional">(optional)</span>
            </span>
            <input value={reference} maxLength={100} disabled={busy} aria-invalid={Boolean(errors.reference)} onChange={(e) => setReference(e.target.value)} />
            <span className="pf-field__hint">For example the bKash transaction ID. The customer sees it.</span>
            {errors.reference && (
              <span className="field__error" role="alert">
                {errors.reference}
              </span>
            )}
          </label>
        </div>
      )}
    </ConfirmDialog>
  );
}
