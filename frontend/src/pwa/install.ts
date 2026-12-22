// Installing ShopSphere as an app (docs/PWA.md). Imported first by main.jsx, so the browser's one-time
// beforeinstallprompt event is caught even if it comes before React has drawn anything.
//
//   Chrome, Edge, Samsung Internet, Opera (Android and desktop): the event is kept, and the browser's own prompt
//     opens only when the customer presses Install app.
//   Safari on iPhone / iPad: no such event; the button explains Share > Add to Home Screen.
//   Firefox, Safari on Mac and others: no event; the button explains the browser's menu, where there is one.
//   Running as the installed app, or just installed: nothing is offered.
import { hasConsent } from '../utils/consent.ts';
import { createStore } from './store.ts';

/** The browser's event (not in TypeScript's DOM types yet). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';

export interface InstallState {
  /** The browser's prompt is ready to open. */
  canPrompt: boolean;
  /** Running as the installed app, or installed from this page. */
  installed: boolean;
  platform: InstallPlatform;
  /** Safari on iPhone / iPad: installable by hand only. */
  manualOnly: boolean;
}

const DISMISS_KEY = 'ss_install_dismissed';
/** "Not now" keeps the banner away this long. */
const DISMISS_DAYS = 30;

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
// iPadOS presents itself as a Mac with a touch screen.
const isIos = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
const platform: InstallPlatform = isIos ? 'ios' : /android/i.test(ua) ? 'android' : 'desktop';

export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: minimal-ui)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

let deferred: BeforeInstallPromptEvent | null = null;

export const installStore = createStore<InstallState>({ canPrompt: false, installed: isStandalone(), platform, manualOnly: isIos });

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep it for the Install button instead of the browser's own mini bar.
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    installStore.set({ canPrompt: true, installed: false });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installStore.set({ canPrompt: false, installed: true });
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => installStore.set({ installed: isStandalone() }));
}

/** Opens the browser's prompt. Each event can be used once; the browser fires a new one later if still possible. */
export const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
  const event = deferred;
  if (!event) return 'unavailable';
  deferred = null;
  installStore.set({ canPrompt: false });
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'accepted') installStore.set({ installed: true });
    else rememberDismissed();
    return outcome;
  } catch {
    return 'unavailable';
  }
};

// ---------- "Not now" ----------
// Kept in local storage only with functional consent (a preference, not needed for the shop to work); otherwise
// for this tab only. Removed with the other functional keys when consent is withdrawn (utils/consent.ts).

const storage = () => (hasConsent('functional') ? localStorage : sessionStorage);

export const rememberDismissed = () => {
  try {
    storage().setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // Storage blocked: the banner simply comes back next time.
  }
};

export const recentlyDismissed = () => {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || sessionStorage.getItem(DISMISS_KEY) || 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
};
