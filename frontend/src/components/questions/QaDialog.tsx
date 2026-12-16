import { Loader2, X } from 'lucide-react';
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';

interface QaDialogProps {
  open: boolean;
  title: string;
  /** Under the title, e.g. what the question is about. */
  subtitle?: ReactNode;
  submitLabel: string;
  busy?: boolean;
  submitDisabled?: boolean;
  /** A problem with the whole form, from the server. */
  error?: string;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

// A modal form for Product Q&A (asking, answering, reporting). The native <dialog> keeps keyboard focus
// inside and closes with Escape; nothing closes it while it is sending.
export default function QaDialog({ open, title, subtitle, submitLabel, busy = false, submitDisabled = false, error, onSubmit, onClose, children }: QaDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy && !submitDisabled) onSubmit();
  };

  return (
    <dialog
      ref={ref}
      className="confirm-dialog qa-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form className="qa-dialog__box" onSubmit={submit} noValidate>
        <div className="qa-dialog__head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <div className="qa-dialog__subtitle">{subtitle}</div>}
          </div>
          <button type="button" className="qa-dialog__close" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
        {error && (
          <p className="qa-dialog__error" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || submitDisabled}>
            {busy && <Loader2 size={16} className="spin" />}
            {submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  placeholder?: string;
  hint?: string;
  error?: string;
  rows?: number;
  autoFocus?: boolean;
}

/** A textarea with a live character count against the limits the server checks. */
export function QaTextField({ label, value, onChange, min, max, placeholder, hint, error, rows = 5, autoFocus }: TextFieldProps) {
  const id = useId();
  const length = value.trim().length;
  const tooShort = length > 0 && length < min;
  return (
    <div className={`qa-field ${error ? 'qa-field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        value={value}
        rows={rows}
        maxLength={max + 50}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={`${id}-help`}
        autoFocus={autoFocus}
      />
      <div className="qa-field__help" id={`${id}-help`}>
        <span className={error ? 'qa-field__msg--error' : ''}>{error || (tooShort ? `At least ${min} characters` : hint)}</span>
        <span className={length > max ? 'qa-field__msg--error' : ''}>
          {length}/{max}
        </span>
      </div>
    </div>
  );
}
