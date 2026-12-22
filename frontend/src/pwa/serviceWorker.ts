// The app's service worker on the page side (docs/PWA.md): registers dist/sw.js in production builds, notices a
// new version waiting, and switches to it only when the customer presses Update now. Then the page reloads once.
//
//   - Never in `npm run dev` (Vite serves files that change all the time; a cache would only get in the way).
//   - HTTPS only (or localhost): browsers refuse service workers elsewhere, and the shop works the same without.
//   - The first visit installs quietly: there is no old version to replace, so nothing is shown and nothing reloads.
//   - A failed install or update leaves the current version running; the browser tries again later.
import { createStore } from './store.ts';

export interface UpdateState {
  /** A new version is installed and waiting. */
  available: boolean;
  /** Update now was pressed; the reload is coming. */
  applying: boolean;
  /** The new version didn't take over in time. */
  failed: boolean;
}

export const updateStore = createStore<UpdateState>({ available: false, applying: false, failed: false });

const SW_URL = '/sw.js';
/** How often an open tab asks the server for a new version. */
const CHECK_EVERY = 60 * 60 * 1000;
const TAKEOVER_TIMEOUT = 10_000;

let registration: ServiceWorkerRegistration | null = null;

const supported = () => import.meta.env.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext;

const watch = (reg: ServiceWorkerRegistration) => {
  const waiting = () => {
    // Only an update: on the first install there is no controller yet.
    if (reg.waiting && navigator.serviceWorker.controller) updateStore.set({ available: true });
  };
  waiting();
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') waiting();
    });
  });
};

export const registerServiceWorker = () => {
  if (!supported()) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  // The new version took over (after Update now): load the page once with its files. Never on the first install,
  // and never twice, so there is no reload loop.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  const start = async () => {
    try {
      registration = await navigator.serviceWorker.register(SW_URL, { scope: '/', updateViaCache: 'none' });
      watch(registration);
      const check = () => registration?.update().catch(() => {});
      setInterval(check, CHECK_EVERY);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    } catch (err) {
      // The shop works without it; only offline support is missing.
      console.warn('[pwa] Service worker not registered:', (err as Error).message);
    }
  };
  // After the page has loaded, so installing never competes with the first paint.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
};

/** Update now: the waiting version takes over and the page reloads (controllerchange above). */
export const applyUpdate = () => {
  const waiting = registration?.waiting;
  if (!waiting) {
    updateStore.set({ available: false });
    return;
  }
  updateStore.set({ applying: true, failed: false });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => {
    if (updateStore.get().applying) updateStore.set({ applying: false, failed: true });
  }, TAKEOVER_TIMEOUT);
};

export const dismissUpdate = () => updateStore.set({ available: false, failed: false });
