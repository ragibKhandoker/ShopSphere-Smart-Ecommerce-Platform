import type { ReactNode } from 'react';
import type { CancelReason } from '../../types/cancellation.ts';
import { REASON_LABELS } from '../../utils/cancellation.ts';

const MAX = 500;

interface ReasonFieldsProps<R extends CancelReason> {
  reasons: readonly R[];
  reason: R | '';
  description: string;
  /** The description can't be left out. */
  explain: boolean;
  /** Who reads it. */
  hint: ReactNode;
  errors: Record<string, string | undefined>;
  disabled: boolean;
  onReason: (reason: R) => void;
  onDescription: (text: string) => void;
}

/** Why something is cancelled: one of a fixed list, and more in one's own words. */
export default function ReasonFields<R extends CancelReason>({
  reasons,
  reason,
  description,
  explain,
  hint,
  errors,
  disabled,
  onReason,
  onDescription,
}: ReasonFieldsProps<R>) {
  const error = errors.description ?? errors.reason;
  return (
    <>
      <label className="pf-field">
        <span className="pf-field__label">Reason</span>
        <select value={reason} disabled={disabled} onChange={(e) => onReason(e.target.value as R)}>
          <option value="" disabled>
            Choose a reason
          </option>
          {reasons.map((r) => (
            <option key={r} value={r}>
              {REASON_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="pf-field">
        <span className="pf-field__label">Details {!explain && <span className="field__optional">(optional)</span>}</span>
        <textarea
          rows={2}
          maxLength={MAX}
          value={description}
          disabled={disabled}
          required={explain}
          aria-invalid={Boolean(error)}
          onChange={(e) => onDescription(e.target.value)}
        />
        <span className="pf-field__hint">
          {hint} {description.length > MAX - 100 && `${description.length}/${MAX}`}
        </span>
      </label>
      {error && (
        <span className="field__error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
