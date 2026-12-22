import { RefreshCw, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { checkConnection } from '../../pwa/network.ts';

interface Props {
  /** Called once the shop answers again (e.g. reload the page that couldn't load). */
  onBack?: () => void;
}

// The in-app offline page (docs/PWA.md): a page of the shop that isn't saved on this device can't open offline.
// The same words as public/offline.html, which the service worker shows when the app itself isn't saved yet.
export default function OfflineScreen({ onBack }: Props) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    setBusy(true);
    setStatus('Checking your connection…');
    if (await checkConnection()) {
      setStatus('');
      if (onBack) onBack();
      else window.location.reload();
    } else {
      setStatus(navigator.onLine ? 'ShopSphere can’t be reached yet. Please try again in a moment.' : 'Still offline. Check your Wi-Fi or mobile data.');
    }
    setBusy(false);
  };

  return (
    <section className="container pwa-offline" aria-labelledby="pwa-offline-title">
      <div className="pwa-offline__card">
        <span className="pwa-offline__icon" aria-hidden="true">
          <WifiOff size={30} />
        </span>
        <h1 id="pwa-offline-title">You're Currently Offline</h1>
        <p>Please check your Internet connection and try again.</p>
        <button type="button" className="btn btn--primary" onClick={retry} disabled={busy}>
          <RefreshCw size={16} className={busy ? 'pwa-spin' : undefined} aria-hidden="true" /> Retry Connection
        </button>
        <p className="pwa-offline__status" role="status" aria-live="polite">
          {status}
        </p>
        <div className="pwa-offline__note">
          <strong>Unavailable while offline</strong>
          <span>Signing in, your cart and wishlist, checkout, payment and orders need the Internet. Nothing is sent or saved until you’re back online.</span>
        </div>
      </div>
    </section>
  );
}
