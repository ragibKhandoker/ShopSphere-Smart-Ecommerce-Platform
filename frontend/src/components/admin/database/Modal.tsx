import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  onClose: () => void;
  /** While true, Escape and the backdrop don't close it (a request is on its way). */
  busy?: boolean;
  wide?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

// A larger dialog than ConfirmDialog, for forms and reports. The native <dialog> keeps focus inside and closes with
// Escape.
export default function Modal({ open, title, description, onClose, busy = false, wide = false, footer, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`dbm-modal ${wide ? 'dbm-modal--wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      {open && (
        <div className="dbm-modal__box">
          <header className="dbm-modal__head">
            <div>
              <h2 id={titleId}>{title}</h2>
              {description && <p>{description}</p>}
            </div>
            <button type="button" className="dbm-modal__close" aria-label="Close" onClick={onClose} disabled={busy}>
              <X size={18} />
            </button>
          </header>
          <div className="dbm-modal__body">{children}</div>
          {footer && <footer className="dbm-modal__foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
