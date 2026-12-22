import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConsent } from '../../context/ConsentContext.tsx';
import { recentlyDismissed, rememberDismissed } from '../../pwa/install.ts';
import { useInstall } from '../../pwa/usePwa.ts';
import InstallAppButton from './InstallAppButton.tsx';

/** Wait a little: nobody wants an install offer before they have seen the shop. */
const DELAY = 8_000;

// A small, closable card on the homepage offering the app (docs/PWA.md). Only when the browser can install it (or on
// iPhone / iPad, where it explains how), never in the installed app, never over the cookie banner, and after
// "Not now" not again for 30 days.
export default function InstallBanner() {
  const { canPrompt, installed, manualOnly } = useInstall();
  const { bannerVisible } = useConsent();
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(recentlyDismissed);

  useEffect(() => {
    const t = setTimeout(() => setReady(true), DELAY);
    return () => clearTimeout(t);
  }, []);

  if (!ready || closed || installed || bannerVisible || !(canPrompt || manualOnly)) return null;

  const close = () => {
    rememberDismissed();
    setClosed(true);
  };

  return (
    <aside className="pwa-banner" aria-labelledby="pwa-banner-title">
      <img className="pwa-banner__icon" src="/icons/icon-192.png" alt="" width="48" height="48" />
      <div className="pwa-banner__text">
        <strong id="pwa-banner-title">Get the ShopSphere app</strong>
        <span>Faster to open, on your home screen, and it loads even on a weak connection.</span>
      </div>
      <div className="pwa-banner__actions">
        <InstallAppButton onDone={() => setClosed(true)} />
        <button type="button" className="btn btn--ghost" onClick={close}>
          Not now
        </button>
      </div>
      <button type="button" className="pwa-banner__close icon-btn" onClick={close} aria-label="Close the app offer">
        <X size={16} />
      </button>
    </aside>
  );
}
