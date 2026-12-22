import { RefreshCw, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { applyUpdate, dismissUpdate } from '../../pwa/serviceWorker.ts';
import { useAppUpdate } from '../../pwa/usePwa.ts';

/** Pages where switching versions could get in the way: the offer waits until the customer leaves them. */
const BUSY = /^\/(checkout|verify-email|verify-identity|restore-account|forgot-password|register|login)(\/|$)/;

// A new version of the shop is ready (docs/PWA.md). Nothing changes until "Update now"; then the new version takes
// over and the page reloads once. Never offered during checkout or sign-in.
export default function UpdateBanner() {
  const { available, applying, failed } = useAppUpdate();
  const { pathname } = useLocation();
  if (!(available || failed) || BUSY.test(pathname)) return null;

  return (
    <div className="pwa-update" role="status" aria-live="polite">
      <RefreshCw size={18} className={applying ? 'pwa-spin' : undefined} aria-hidden="true" />
      <p>
        {failed
          ? 'The update didn’t finish. Close and reopen ShopSphere to get the latest version.'
          : 'A new version of ShopSphere is available. Update now to get the latest features.'}
      </p>
      {!failed && (
        <button type="button" className="btn btn--primary btn--sm" onClick={applyUpdate} disabled={applying}>
          {applying ? 'Updating…' : 'Update now'}
        </button>
      )}
      <button type="button" className="icon-btn pwa-update__close" onClick={dismissUpdate} aria-label="Later" disabled={applying}>
        <X size={16} />
      </button>
    </div>
  );
}
