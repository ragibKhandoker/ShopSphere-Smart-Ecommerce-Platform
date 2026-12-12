import { useState } from 'react';
import type { Order, Shipment } from '../../types/order.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

interface ShipOrderDialogProps {
  /** The order to ship; null keeps the dialog closed. Give it a `key` per order so the fields start empty. */
  order: Order | null;
  /** Field errors from the server. */
  errors: Record<string, string>;
  busy: boolean;
  onConfirm: (shipment: Shipment) => void;
  onCancel: () => void;
}

const FIELDS: { name: keyof Shipment; label: string; type: string; maxLength?: number; placeholder?: string }[] = [
  { name: 'courier', label: 'Courier', type: 'text', maxLength: 60, placeholder: 'e.g. Pathao, RedX, Sundarban' },
  { name: 'trackingNumber', label: 'Tracking number', type: 'text', maxLength: 60 },
  { name: 'trackingUrl', label: 'Tracking link', type: 'url', maxLength: 500, placeholder: 'https://' },
  { name: 'estimatedDelivery', label: 'Expected delivery', type: 'date' },
];

// "Mark shipped": asks for the courier and tracking details, all optional. The customer gets
// them by email and on the order page, so only real ones should be entered.
export default function ShipOrderDialog({ order, errors, busy, onConfirm, onCancel }: ShipOrderDialogProps) {
  const [values, setValues] = useState<Shipment>({});

  return (
    <ConfirmDialog
      open={Boolean(order)}
      tone="primary"
      title="Mark as shipped?"
      message={
        order
          ? `The customer will be emailed that order #${order.orderNumber} is on its way. Tracking details are optional: leave out what you don’t have.`
          : ''
      }
      confirmLabel="Mark shipped"
      busy={busy}
      onConfirm={() => onConfirm(values)}
      onCancel={onCancel}
    >
      <div className="ship-form">
        {FIELDS.map(({ name, label, ...input }) => (
          <label key={name} className="pf-field">
            <span className="pf-field__label">{label}</span>
            <input
              {...input}
              value={values[name] ?? ''}
              min={input.type === 'date' ? new Date().toLocaleDateString('en-CA') : undefined}
              disabled={busy}
              aria-invalid={Boolean(errors[name])}
              onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
            />
            {errors[name] && (
              <span className="field__error" role="alert">
                {errors[name]}
              </span>
            )}
          </label>
        ))}
      </div>
    </ConfirmDialog>
  );
}
