import { Eye, EyeOff } from 'lucide-react';
import { useId, useState } from 'react';

// Labelled input with an inline error and an optional show/hide toggle for passwords.
// `icon`: optional lucide icon shown inside the input on the left.
/**
 * @param {{
 *   label: import('react').ReactNode;
 *   error?: string;
 *   hint?: string;
 *   aside?: import('react').ReactNode;
 *   icon?: import('react').ElementType;
 * } & import('react').InputHTMLAttributes<HTMLInputElement>} props
 */
export default function FormField({ label, error, type = 'text', hint, aside, icon: Icon, ...inputProps }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const isPassword = type === 'password';
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className={`field ${error ? 'field--error' : ''}`}>
      <div className="field__label-row">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className={`field__control ${Icon ? 'field__control--icon' : ''}`}>
        {Icon && <Icon size={18} className="field__icon" aria-hidden="true" />}
        <input
          id={id}
          type={isPassword && visible ? 'text' : type}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          {...inputProps}
        />
        {isPassword && (
          <button
            type="button"
            className="field__toggle"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? 'Hide password' : 'Show password'}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {error ? (
        <p className="field__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : (
        hint && (
          <p className="field__hint" id={`${id}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}
