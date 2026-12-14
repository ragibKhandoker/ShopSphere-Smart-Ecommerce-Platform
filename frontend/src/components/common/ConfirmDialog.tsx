import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  /** The button that changes nothing. */
  cancelLabel?: string;
  busy?: boolean;
  /** The action isn't possible yet, e.g. a choice in `children` is missing. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Extra content under the message, e.g. a reason field. */
  children?: ReactNode;
  /** 'primary' for a positive action such as approving; defaults to the red danger button. */
  tone?: 'danger' | 'primary';
}

// Modal "are you sure?" box for destructive actions. Uses the native <dialog>, which keeps
// keyboard focus inside while open and closes with Escape.
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  busy = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
  tone = 'danger',
}: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-text"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its box) cancels.
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="confirm-dialog__box">
        <span className={`confirm-dialog__icon ${tone === 'primary' ? 'confirm-dialog__icon--primary' : ''}`} aria-hidden="true">
          {tone === 'primary' ? <CheckCircle2 size={22} /> : <AlertTriangle size={22} />}
        </span>
        <h2 id="confirm-dialog-title">{title}</h2>
        <p id="confirm-dialog-text">{message}</p>
        {children}
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy} autoFocus>
            {cancelLabel}
          </button>
          <button type="button" className={`btn ${tone === 'primary' ? 'btn--primary' : 'btn--danger'}`} onClick={onConfirm} disabled={busy || confirmDisabled}>
            {busy && <Loader2 size={16} className="spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
