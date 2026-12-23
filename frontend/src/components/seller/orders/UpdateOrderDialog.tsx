import type { DeliveryFailureReason } from '@shopsphere/shared';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { Shipment } from '../../../types/order.ts';
import type { SellerOrder, SellerSettableStatus, UpdateSellerOrderInput } from '../../../types/seller.ts';
import { FULFILLMENT_LABELS } from '../../../utils/orderStatus.ts';
import ConfirmDialog from '../../common/ConfirmDialog.tsx';
import FailureReasonField from '../../orders/FailureReasonField.tsx';
import FulfillmentBadge from '../../orders/FulfillmentBadge.tsx';
import ShipmentFields from '../../orders/ShipmentFields.tsx';

const EXPLAIN: Record<SellerSettableStatus, string> = {
  confirmed: 'You have the items and will send them.',
  processing: 'You are getting the items ready.',
  packed: 'The parcel is closed and waits for the courier.',
  shipped: 'The courier has the parcel. After this you can’t cancel the order any more.',
  out_for_delivery: 'The courier is bringing the parcel to the customer today.',
  delivered: 'The customer has the parcel. This is the last step and can’t be undone.',
  delivery_failed: 'The courier couldn’t hand it over. You can send it again later. If it comes back for good, ShopSphere cancels it and the items return to your stock.',
};

interface UpdateOrderDialogProps {
  /** null keeps it closed. Give it a new `key` each time it opens, so it starts empty. */
  order: SellerOrder | null;
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (input: UpdateSellerOrderInput) => void;
  onCancel: () => void;
}

/** Moves the seller's part of an order to the next step. The server says which steps are possible. */
export default function UpdateOrderDialog({ order, errors, busy, onConfirm, onCancel }: UpdateOrderDialogProps) {
  const choices = order?.nextStatuses ?? [];
  const [chosen, setChosen] = useState<SellerSettableStatus | null>(null);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<DeliveryFailureReason>('CUSTOMER_UNAVAILABLE');
  const [shipment, setShipment] = useState<Shipment>({});
  const status = chosen ?? choices[0];
  const failed = status === 'delivery_failed';

  return (
    <ConfirmDialog
      open={Boolean(order && status)}
      tone={failed ? 'danger' : 'primary'}
      title="Update order status"
      message={order ? `Order #${order.orderNumber}. The customer is emailed about the change, and steps can’t be taken back.` : ''}
      confirmLabel={status ? `Mark as ${FULFILLMENT_LABELS[status].toLowerCase()}` : ''}
      busy={busy}
      confirmDisabled={failed && !note.trim()}
      onConfirm={() => status && onConfirm({ status, note: note.trim(), ...(status === 'shipped' && { shipment }), ...(failed && { failureReason: reason }) })}
      onCancel={onCancel}
    >
      {order && status && (
        <div className="so-dialog">
          <p className="so-dialog__change">
            <FulfillmentBadge status={order.status} />
            <ArrowRight size={16} aria-label="to" />
            <FulfillmentBadge status={status} />
          </p>
          {choices.length > 1 && (
            <label className="pf-field">
              <span className="pf-field__label">New status</span>
              <select value={status} disabled={busy} onChange={(e) => setChosen(e.target.value as SellerSettableStatus)}>
                {choices.map((s) => (
                  <option key={s} value={s}>
                    {FULFILLMENT_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="so-dialog__explain">{EXPLAIN[status]}</p>
          {failed && <FailureReasonField value={reason} disabled={busy} onChange={setReason} />}
          {status === 'shipped' && <ShipmentFields values={shipment} errors={errors} disabled={busy} onChange={setShipment} />}
          <label className="pf-field">
            <span className="pf-field__label">
              {failed ? 'What went wrong?' : 'Note'} {!failed && <span className="field__optional">(optional)</span>}
            </span>
            <input value={note} maxLength={300} disabled={busy} required={failed} placeholder={failed ? 'For example: nobody at home, phone switched off' : undefined} onChange={(e) => setNote(e.target.value)} aria-invalid={Boolean(errors.note)} />
            <span className="pf-field__hint">Kept in the order’s history. The customer doesn’t see it.</span>
            {errors.note && (
              <span className="field__error" role="alert">
                {errors.note}
              </span>
            )}
          </label>
        </div>
      )}
    </ConfirmDialog>
  );
}
