import type { ReactElement, ReactNode } from 'react';

interface ProductFieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  /** Shown after the label, e.g. "Admin only". */
  tag?: string;
  className?: string;
  children: ReactElement;
}

/** A labelled input of the product forms (seller and admin), with its hint or error below. */
export default function ProductField({ label, error, hint, optional, tag, className = '', children }: ProductFieldProps) {
  return (
    <label className={`pf-field ${error ? 'pf-field--error' : ''} ${className}`}>
      <span className="pf-field__label">
        {label} {optional && <span className="field__optional">(optional)</span>}
        {tag && <span className="pf-field__tag">{tag}</span>}
      </span>
      {children}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="pf-field__hint">{hint}</span>
      )}
    </label>
  );
}
