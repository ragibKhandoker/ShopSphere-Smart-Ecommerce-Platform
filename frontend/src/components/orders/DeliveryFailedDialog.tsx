import type { DeliveryFailureReason } from '@shopsphere/shared';
import { useState } from 'react';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import FailureReasonField from './FailureReasonField.tsx';

interface DeliveryFailedDialogProps {
  open: boolean;
  orderNumber: string;
  /** Whose package it is, when the order has several. */
  shopName?: string;
  busy: boolean;
  onConfirm: (note: string, failureReason: DeliveryFailureReason) => void;
  onCancel: () => void;
}

/** An admin records that the courier couldn't hand over a parcel. Give it a new `key` each time it opens. */
export default function DeliveryFailedDialog({ open, orderNumber, shopName, busy, onConfirm, onCancel }: DeliveryFailedDialogProps) {
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<DeliveryFailureReason>('CUSTOMER_UNAVAILABLE');
  return (
    <ConfirmDialog
      open={open}
      title="Delivery failed?"
      message={`Order #${orderNumber}${shopName ? `, the package of ${shopName}` : ''}. The stock doesn’t change yet: send the parcel again, or cancel it to put the items back.`}
      confirmLabel="Mark as failed"
      cancelLabel="Go back"
      busy={busy}
      confirmDisabled={!note.trim()}
      onConfirm={() => onConfirm(note.trim(), reason)}
      onCancel={onCancel}
    >
      <div className="so-dialog">
        <FailureReasonField value={reason} disabled={busy} onChange={setReason} />
        <label className="pf-field">
          <span className="pf-field__label">What went wrong?</span>
          <input value={note} maxLength={300} disabled={busy} required placeholder="For example: nobody at home, phone switched off" onChange={(e) => setNote(e.target.value)} />
          <span className="pf-field__hint">The seller sees this. The customer is only told that the delivery failed.</span>
        </label>
      </div>
    </ConfirmDialog>
  );
}
