import { useState } from 'react';
import type { SellerOrder } from '../../../types/seller.ts';
import ConfirmDialog from '../../common/ConfirmDialog.tsx';

const REASONS = ['The item is out of stock', 'The item is damaged', 'The price or description was wrong', 'We can’t deliver to this address', 'The customer asked to cancel'];
const OTHER = 'other';
const MIN_LENGTH = 5;

interface CancelOrderDialogProps {
  /** null keeps it closed. Give it a new `key` each time it opens, so it starts empty. */
  order: SellerOrder | null;
  error?: string;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** Cancels the seller's part of an order. Always with a reason, which the customer sees. */
export default function CancelOrderDialog({ order, error, busy, onConfirm, onCancel }: CancelOrderDialogProps) {
  const [picked, setPicked] = useState('');
  const [text, setText] = useState('');
  const reason = (picked === OTHER ? text : picked).trim();

  return (
    <ConfirmDialog
      open={Boolean(order)}
      title="Cancel this order?"
      message={
        order
          ? `Your items in order #${order.orderNumber} won’t be sent, and go back in stock. The customer is emailed the reason. This can’t be undone.`
          : ''
      }
      confirmLabel="Cancel order"
      cancelLabel="Keep order"
      busy={busy}
      confirmDisabled={reason.length < MIN_LENGTH}
      onConfirm={() => onConfirm(reason)}
      onCancel={onCancel}
    >
      <div className="so-dialog">
        <label className="pf-field">
          <span className="pf-field__label">Reason</span>
          <select value={picked} disabled={busy} onChange={(e) => setPicked(e.target.value)}>
            <option value="" disabled>
              Choose a reason
            </option>
            {REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
            <option value={OTHER}>Another reason…</option>
          </select>
        </label>
        {picked === OTHER && (
          <label className="pf-field">
            <span className="pf-field__label">What happened?</span>
            <textarea rows={3} maxLength={300} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} aria-invalid={Boolean(error)} />
            <span className="pf-field__hint">The customer sees this. {text.length}/300</span>
          </label>
        )}
        {error && (
          <span className="field__error" role="alert">
            {error}
          </span>
        )}
      </div>
    </ConfirmDialog>
  );
}
