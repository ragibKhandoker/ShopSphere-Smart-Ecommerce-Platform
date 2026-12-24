import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X, type LucideIcon } from 'lucide-react';
import { memo } from 'react';
import { toast, type ToastItem, type ToastType } from '../../utils/toast.ts';

// The type is said in words too, for screen readers: never by colour alone.
const LOOK: Record<ToastType, { icon: LucideIcon; label: string }> = {
  success: { icon: CheckCircle2, label: 'Success' },
  error: { icon: AlertCircle, label: 'Error' },
  warning: { icon: AlertTriangle, label: 'Warning' },
  info: { icon: Info, label: 'Information' },
  loading: { icon: Loader2, label: 'In progress' },
};

function ToastCard({ item }: { item: ToastItem }) {
  const { id, type, title, message, action, quiet, duration, revision, leaving } = item;
  const { icon: Icon, label } = LOOK[type];
  return (
    <div
      className={`toast toast--${type} ${leaving ? 'is-leaving' : ''}`}
      role={quiet ? undefined : type === 'error' ? 'alert' : 'status'}
      aria-atomic={quiet ? undefined : true}
      aria-busy={type === 'loading' || undefined}
    >
      <span className="toast__icon" aria-hidden="true">
        <Icon size={20} className={type === 'loading' ? 'spin' : undefined} />
      </span>
      <div className="toast__text">
        <span className="toast__type">{label}: </span>
        {title && <strong>{title}</strong>}
        <span className="toast__message">{message}</span>
        {action && (
          <button
            type="button"
            className="toast__action"
            onClick={() => {
              toast.dismiss(id);
              action.onClick();
            }}
          >
            {action.label}
          </button>
        )}
      </div>
      <button type="button" className="toast__close" onClick={() => toast.dismiss(id)} aria-label={`Close: ${title ?? message}`}>
        <X size={16} aria-hidden="true" />
      </button>
      {Number.isFinite(duration) && <span key={revision} className="toast__timer" style={{ animationDuration: `${duration}ms` }} aria-hidden="true" />}
    </div>
  );
}

export default memo(ToastCard);
