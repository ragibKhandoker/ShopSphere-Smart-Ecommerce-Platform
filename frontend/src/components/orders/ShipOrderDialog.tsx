import { useState } from 'react';
import type { Order, Shipment } from '../../types/order.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import ShipmentFields from './ShipmentFields.tsx';

interface ShipOrderDialogProps {
  /** The order to ship; null keeps the dialog closed. Give it a `key` per order so the fields start empty. */
  order: Order | null;
  /** Set when only one part of the order is shipped: who sends it. */
  shopName?: string;
  /** Field errors from the server. */
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (shipment: Shipment) => void;
  onCancel: () => void;
}

// "Mark shipped": asks for the courier and tracking details, all optional. The customer gets
// them by email and on the order page, so only real ones should be entered.
export default function ShipOrderDialog({ order, shopName, errors, busy, onConfirm, onCancel }: ShipOrderDialogProps) {
  const [values, setValues] = useState<Shipment>({});
  const what = order && (shopName ? `the items from ${shopName} in order #${order.orderNumber} are` : `order #${order.orderNumber} is`);

  return (
    <ConfirmDialog
      open={Boolean(order)}
      tone="primary"
      title="Mark as shipped?"
      message={what ? `The customer will be emailed that ${what} on the way. Tracking details are optional: leave out what you don’t have.` : ''}
      confirmLabel="Mark shipped"
      busy={busy}
      onConfirm={() => onConfirm(values)}
      onCancel={onCancel}
    >
      <ShipmentFields values={values} errors={errors} disabled={busy} onChange={setValues} />
    </ConfirmDialog>
  );
}
