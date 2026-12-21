import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import type { ReturnInput, ReturnReason } from '../../types/returns.ts';
import { formatPrice } from '../../utils/format.js';
import { RETURN_REASON_LABELS, RETURN_REASONS, type ReturnLine } from '../../utils/returns.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import ItemPhoto from './ItemPhoto.tsx';

const MAX = 500;

interface ReturnItemsDialogProps {
  open: boolean;
  orderNumber: string;
  fulfillmentId: string;
  shopName: string;
  /** The last day it can be asked for. */
  until: string | null;
  lines: ReturnLine[];
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (input: ReturnInput) => void;
  onCancel: () => void;
}

/**
 * Asks to send delivered items of one package back: which, how many and why. Nothing is chosen at first.
 * Give it a new `key` each time it opens.
 */
export default function ReturnItemsDialog({ open, orderNumber, fulfillmentId, shopName, until, lines, errors, busy, onConfirm, onCancel }: ReturnItemsDialogProps) {
  const [chosen, setChosen] = useState<Record<string, number>>(() => (lines.length === 1 && lines[0].left === 1 ? { [lines[0].productId]: 1 } : {}));
  const [reason, setReason] = useState<ReturnReason | ''>('');
  const [description, setDescription] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());

  const picked = lines.filter((l) => chosen[l.productId]);
  const units = picked.reduce((n, l) => n + chosen[l.productId], 0);
  const worth = picked.reduce((n, l) => n + l.price * chosen[l.productId], 0);
  const explain = reason === 'other';
  const ready = units > 0 && reason !== '' && (!explain || description.trim() !== '');
  const error = errors.description ?? errors.reason ?? errors.items;

  const set = (line: ReturnLine, quantity: number) => setChosen((c) => ({ ...c, [line.productId]: Math.min(Math.max(quantity, 0), line.left) }));

  const submit = () => {
    if (reason === '') return;
    onConfirm({
      fulfillmentId,
      items: picked.map((l) => ({ productId: l.productId, quantity: chosen[l.productId] })),
      reason,
      ...(description.trim() && { description: description.trim() }),
      requestId,
    });
  };

  return (
    <ConfirmDialog
      open={open}
      tone="primary"
      title="What would you like to return?"
      message={`Order #${orderNumber}${shopName ? ` · ${shopName}` : ''}. ${shopName || 'ShopSphere'} looks at your request first, then tells you how to send the items back.`}
      confirmLabel={units ? `Ask to return ${units} ${units === 1 ? 'item' : 'items'}` : 'Ask to return'}
      cancelLabel="Not now"
      busy={busy}
      confirmDisabled={!ready}
      onConfirm={submit}
      onCancel={onCancel}
    >
      <div className="so-dialog cancel-dialog">
        <ul className="cancel-lines">
          {lines.map((line) => {
            const quantity = chosen[line.productId] ?? 0;
            return (
              <li key={line.productId} className={quantity ? 'is-chosen' : ''}>
                <label>
                  <input type="checkbox" checked={quantity > 0} disabled={busy} onChange={(e) => set(line, e.target.checked ? line.left : 0)} />
                  <ItemPhoto image={line.image} size={44} />
                  <span>
                    <strong title={line.title}>{line.title}</strong>
                    <small>{formatPrice(line.price)}</small>
                  </span>
                </label>
                {line.left > 1 && (
                  <div className="cancel-qty" role="group" aria-label={`How many of ${line.title}`}>
                    <button type="button" aria-label="One less" disabled={busy || quantity === 0} onClick={() => set(line, quantity - 1)}>
                      <Minus size={14} />
                    </button>
                    <output aria-live="polite">
                      {quantity}
                      <small>/{line.left}</small>
                    </output>
                    <button type="button" aria-label="One more" disabled={busy || quantity === line.left} onClick={() => set(line, quantity + 1)}>
                      <Plus size={14} />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="cancel-sum" aria-live="polite">
          <span>
            {units} {units === 1 ? 'item' : 'items'} · {formatPrice(worth)}
          </span>
          <small>The refund is worked out when the items are back: their price, less their share of any coupon.</small>
        </p>

        <section className="cancel-policy" aria-label="Return policy">
          <strong>Return policy</strong>
          <ul>
            <li>{until ? `You can ask until ${formatDateTime(until)}.` : 'Returns are possible for a few days after delivery.'}</li>
            <li>Items should be unused, with their tags and in the original box.</li>
            <li>Once they arrive back and are checked, ShopSphere sends your money back and emails you.</li>
          </ul>
        </section>

        <label className="pf-field">
          <span className="pf-field__label">Reason</span>
          <select value={reason} disabled={busy} onChange={(e) => setReason(e.target.value as ReturnReason)}>
            <option value="" disabled>
              Choose a reason
            </option>
            {RETURN_REASONS.map((r) => (
              <option key={r} value={r}>
                {RETURN_REASON_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="pf-field">
          <span className="pf-field__label">Details {!explain && <span className="field__optional">(optional)</span>}</span>
          <textarea rows={2} maxLength={MAX} value={description} disabled={busy} required={explain} aria-invalid={Boolean(error)} onChange={(e) => setDescription(e.target.value)} />
          <span className="pf-field__hint">
            The seller sees this. {description.length > MAX - 100 && `${description.length}/${MAX}`}
          </span>
        </label>
        {error && (
          <span className="field__error" role="alert">
            {error}
          </span>
        )}
      </div>
    </ConfirmDialog>
  );
}
