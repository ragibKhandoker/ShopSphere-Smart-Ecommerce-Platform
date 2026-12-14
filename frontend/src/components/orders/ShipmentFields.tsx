import type { Shipment } from '../../types/order.ts';

const FIELDS: { name: keyof Shipment; label: string; type: string; maxLength?: number; placeholder?: string }[] = [
  { name: 'courier', label: 'Courier', type: 'text', maxLength: 60, placeholder: 'e.g. Pathao, RedX, Sundarban' },
  { name: 'trackingNumber', label: 'Tracking number', type: 'text', maxLength: 60 },
  { name: 'trackingUrl', label: 'Tracking link', type: 'url', maxLength: 500, placeholder: 'https://' },
  { name: 'estimatedDelivery', label: 'Expected delivery', type: 'date' },
];

interface ShipmentFieldsProps {
  values: Shipment;
  /** From the server, under the field's name or "shipment.<name>". */
  errors: Record<string, string | undefined>;
  disabled: boolean;
  onChange: (values: Shipment) => void;
}

/** Courier and tracking details, for the admin's and the seller's "shipped" dialogs. All optional. */
export default function ShipmentFields({ values, errors, disabled, onChange }: ShipmentFieldsProps) {
  return (
    <div className="ship-form">
      {FIELDS.map(({ name, label, ...input }) => {
        const error = errors[name] ?? errors[`shipment.${name}`];
        return (
          <label key={name} className="pf-field">
            <span className="pf-field__label">{label}</span>
            <input
              {...input}
              value={values[name] ?? ''}
              min={input.type === 'date' ? new Date().toLocaleDateString('en-CA') : undefined}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              onChange={(e) => onChange({ ...values, [name]: e.target.value })}
            />
            {error && (
              <span className="field__error" role="alert">
                {error}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}
