import { Minus, Plus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { CancelRole } from '../../types/cancellation.ts';
import { REASONS, type CancelLine, type ReasonOf } from '../../utils/cancellation.ts';
import { formatPrice } from '../../utils/format.js';
import { FULFILLMENT_LABELS } from '../../utils/orderStatus.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import ItemPhoto from './ItemPhoto.tsx';
import ReasonFields from './ReasonFields.tsx';

export interface CancelInput<R extends CancelRole> {
  items: { productId: string; quantity: number }[];
  reason: ReasonOf<R>;
  description?: string;
  /** The same for every try of one opened dialog, so a second click can't cancel twice. */
  requestId: string;
  /** Only admins: something that is shipped or delivered. */
  override?: boolean;
}

interface CancelItemsDialogProps<R extends CancelRole> {
  role: R;
  open: boolean;
  orderNumber: string;
  lines: CancelLine[];
  /** It was paid for, so money has to be given back. */
  paid: boolean;
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (input: CancelInput<R>) => void;
  onCancel: () => void;
}

const HINTS: Record<CancelRole, string> = {
  customer: 'The seller sees this.',
  seller: 'The customer sees this.',
  admin: 'The customer and the seller see this.',
};

/**
 * Cancels an order or some of its items, for customers, sellers and admins: what, how many and why.
 * Give it a new `key` each time it opens, so it starts with everything chosen that can be cancelled.
 */
export default function CancelItemsDialog<R extends CancelRole>({ role, open, orderNumber, lines, paid, errors, busy, onConfirm, onCancel }: CancelItemsDialogProps<R>) {
  const [chosen, setChosen] = useState<Record<string, number>>(() => Object.fromEntries(lines.filter((l) => !l.late).map((l) => [l.productId, l.left])));
  const [reason, setReason] = useState<ReasonOf<R> | ''>('');
  const [description, setDescription] = useState('');
  const [sure, setSure] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());

  const picked = lines.filter((l) => chosen[l.productId]);
  const units = picked.reduce((n, l) => n + chosen[l.productId], 0);
  const worth = picked.reduce((n, l) => n + l.price * chosen[l.productId], 0);
  const everything = lines.every((l) => chosen[l.productId] === l.left);
  const override = picked.some((l) => l.late);
  const explain = reason === 'other' || override;
  const ready = units > 0 && reason !== '' && (!explain || description.trim() !== '') && (!override || sure);

  const set = (line: CancelLine, quantity: number) => setChosen((c) => ({ ...c, [line.productId]: Math.min(Math.max(quantity, 0), line.left) }));

  const submit = () => {
    if (reason === '') return;
    onConfirm({
      items: picked.map((l) => ({ productId: l.productId, quantity: chosen[l.productId] })),
      reason,
      ...(description.trim() && { description: description.trim() }),
      requestId,
      ...(override && { override }),
    });
  };

  return (
    <ConfirmDialog
      open={open}
      title={lines.length > 1 || lines[0]?.left > 1 ? 'What would you like to cancel?' : 'Cancel this order?'}
      message={`Order #${orderNumber}. Cancelled items won’t be delivered and go back in stock. This can’t be undone.`}
      confirmLabel={everything ? 'Cancel order' : `Cancel ${units || ''} ${units === 1 ? 'item' : 'items'}`}
      cancelLabel="Keep order"
      busy={busy}
      confirmDisabled={!ready}
      onConfirm={submit}
      onCancel={onCancel}
    >
      <div className="so-dialog cancel-dialog">
        <ul className="cancel-lines">
          {lines.map((line) => {
            const quantity = chosen[line.productId] ?? 0;
            const single = line.left === 1;
            return (
              <li key={line.productId} className={quantity ? 'is-chosen' : ''}>
                <label>
                  <input type="checkbox" checked={quantity > 0} disabled={busy} onChange={(e) => set(line, e.target.checked ? line.left : 0)} />
                  <ItemPhoto image={line.image} size={44} />
                  <span>
                    <strong title={line.title}>{line.title}</strong>
                    <small>
                      {formatPrice(line.price)}
                      {line.shopName && ` · ${line.shopName}`}
                      {line.late && <em>{FULFILLMENT_LABELS[line.late]}</em>}
                    </small>
                  </span>
                </label>
                {!single && (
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
          <small>{paid ? 'Already paid: a refund will be arranged.' : 'Nothing was paid yet, so no refund is needed.'}</small>
        </p>

        {role === 'customer' && (
          <section className="cancel-policy" aria-label="Cancellation policy">
            <strong>Cancellation policy</strong>
            <ul>
              <li>Cancelling is free until the seller starts preparing your items.</li>
              <li>After that you can ask the seller. Once the parcel is shipped it can’t be cancelled.</li>
              <li>{paid ? 'What you paid for these items is sent back by ShopSphere. We email you when it’s done.' : 'With Cash on Delivery you simply don’t pay for what is cancelled.'}</li>
            </ul>
          </section>
        )}

        {override && (
          <div className="cancel-override" role="note">
            <ShieldAlert size={20} aria-hidden="true" />
            <div>
              <strong>This goes beyond the normal rules</strong>
              <p>Some of these items are already shipped or delivered. They are added to the stock right away, so make sure they really come back. Explain why below.</p>
              <label>
                <input type="checkbox" checked={sure} disabled={busy} onChange={(e) => setSure(e.target.checked)} /> Cancel them anyway
              </label>
            </div>
          </div>
        )}

        <ReasonFields
          reasons={REASONS[role] as readonly ReasonOf<R>[]}
          reason={reason}
          description={description}
          explain={explain}
          hint={HINTS[role]}
          errors={errors}
          disabled={busy}
          onReason={setReason}
          onDescription={setDescription}
        />
      </div>
    </ConfirmDialog>
  );
}
