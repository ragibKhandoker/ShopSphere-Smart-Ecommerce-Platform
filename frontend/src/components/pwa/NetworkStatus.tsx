import { CloudOff, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { checkConnection } from '../../pwa/network.ts';
import { useNetwork } from '../../pwa/usePwa.ts';

// A slim, non-blocking notice about the connection (docs/PWA.md): the device is offline, or it is online but the
// shop doesn't answer, and briefly when everything works again. Announced to screen readers.
export default function NetworkStatus() {
  const { status, recovered } = useNetwork();
  const [checking, setChecking] = useState(false);

  if (status === 'online' && !recovered) return null;

  const retry = async () => {
    setChecking(true);
    await checkConnection();
    setChecking(false);
  };

  if (status === 'online') {
    return (
      <div className="pwa-net pwa-net--ok" role="status" aria-live="polite">
        <Wifi size={16} aria-hidden="true" /> You’re back online.
      </div>
    );
  }

  return (
    <div className="pwa-net" role="status" aria-live="polite">
      {status === 'offline' ? <WifiOff size={16} aria-hidden="true" /> : <CloudOff size={16} aria-hidden="true" />}
      <span>
        {status === 'offline' ? (
          <>
            <strong>You’re offline.</strong> Saved pages still open; signing in, cart, checkout and orders need the Internet.
            Saved prices and stock may have changed.
          </>
        ) : (
          <>
            <strong>Can’t reach ShopSphere right now.</strong> Your connection works, but the shop isn’t answering. Trying again…
          </>
        )}
      </span>
      <button type="button" className="pwa-net__retry" onClick={retry} disabled={checking}>
        <RefreshCw size={14} className={checking ? 'pwa-spin' : undefined} aria-hidden="true" />
        {checking ? 'Checking…' : 'Retry'}
      </button>
    </div>
  );
}
