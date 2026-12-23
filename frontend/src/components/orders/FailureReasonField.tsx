import type { DeliveryFailureReason } from '@shopsphere/shared';

/** Why a parcel couldn't be handed over (docs/COD_RISK.md). Courier and outside causes never count against the customer. */
export const FAILURE_REASON_LABELS: Record<DeliveryFailureReason, string> = {
  CUSTOMER_UNAVAILABLE: 'Customer unavailable',
  CUSTOMER_REFUSED: 'Customer refused the parcel',
  WRONG_ADDRESS: 'Wrong or incomplete address',
  COURIER_ISSUE: 'Courier issue',
  WEATHER_OR_EXTERNAL_ISSUE: 'Weather or other outside cause',
  OTHER: 'Other',
};

interface FailureReasonFieldProps {
  value: DeliveryFailureReason;
  disabled?: boolean;
  onChange: (reason: DeliveryFailureReason) => void;
}

/** The cause of a failed delivery, chosen from a list, next to the free-text note. */
export default function FailureReasonField({ value, disabled, onChange }: FailureReasonFieldProps) {
  return (
    <label className="pf-field">
      <span className="pf-field__label">Reason</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as DeliveryFailureReason)}>
        {(Object.keys(FAILURE_REASON_LABELS) as DeliveryFailureReason[]).map((r) => (
          <option key={r} value={r}>
            {FAILURE_REASON_LABELS[r]}
          </option>
        ))}
      </select>
      <span className="pf-field__hint">Courier and weather problems are never held against the customer.</span>
    </label>
  );
}
