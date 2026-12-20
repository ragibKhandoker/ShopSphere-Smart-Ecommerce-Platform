import { CheckCircle2, Info, X } from 'lucide-react';
import { useShop } from '../../context/ShopContext.tsx';

// In the browser's top layer, so a message also shows above an open <dialog>. Browsers without popovers
// show it as before.
const showOnTop = (el) => {
  if (el?.showPopover && !el.matches(':popover-open')) el.showPopover();
};

// Plain toast (bottom): cart / wishlist messages.
// Titled notice (top): account events such as "Signed in successfully", with an icon,
// a close button and a bar that runs down until it disappears.
export default function Toast() {
  const { toast, dismissToast } = useShop();
  if (!toast) return null;

  if (!toast.title) {
    return (
      <div ref={showOnTop} popover="manual" className="toast" role="status" key={toast.key}>
        <span>{toast.message}</span>
      </div>
    );
  }

  const Icon = toast.variant === 'info' ? Info : CheckCircle2;
  return (
    <div className={`notice notice--${toast.variant || 'success'}`} role="status" aria-live="polite" key={toast.key}>
      <span className="notice__icon" aria-hidden="true">
        <Icon size={22} />
      </span>
      <div className="notice__text">
        <strong>{toast.title}</strong>
        <span>{toast.message}</span>
      </div>
      <button type="button" className="notice__close" onClick={dismissToast} aria-label="Dismiss">
        <X size={16} />
      </button>
      <span className="notice__timer" style={{ animationDuration: `${toast.duration}ms` }} aria-hidden="true" />
    </div>
  );
}
