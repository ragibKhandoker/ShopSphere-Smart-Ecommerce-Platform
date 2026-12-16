// Loads optional third-party scripts (analytics, marketing, functional widgets) only after the visitor agreed
// to their category, and removes them again when consent is withdrawn (docs/COOKIE_CONSENT.md).
//
// ShopSphere loads no such script today. To add one, register it here instead of putting a <script> tag in
// index.html, and list its cookies in the Cookie Policy page:
//
//   registerScript({ id: 'ga', category: 'analytics', src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXX',
//                    cookies: [/^_ga/], onRevoke: () => { ... } });
import { hasConsent, subscribeConsent, deleteCookie, type OptionalConsentCategory } from './consent.ts';

export interface OptionalScript {
  /** Unique name; the <script> element gets id="consent-script-<id>". */
  id: string;
  category: OptionalConsentCategory;
  src: string;
  /** Cookies the script sets, removed when consent for its category is withdrawn. */
  cookies?: (string | RegExp)[];
  /** Runs once the script has loaded. */
  onLoad?: () => void;
  /** Stops whatever the script started (timers, globals) when consent is withdrawn. */
  onRevoke?: () => void;
}

const registered = new Map<string, OptionalScript>();
const elementId = (id: string) => `consent-script-${id}`;

const load = (script: OptionalScript) => {
  if (document.getElementById(elementId(script.id))) return;
  const el = document.createElement('script');
  el.id = elementId(script.id);
  el.src = script.src;
  el.async = true;
  el.dataset.consentCategory = script.category;
  if (script.onLoad) el.addEventListener('load', script.onLoad, { once: true });
  document.head.appendChild(el);
};

const unload = (script: OptionalScript) => {
  const el = document.getElementById(elementId(script.id));
  if (!el) return;
  el.remove();
  for (const name of document.cookie.split('; ').map((c) => c.split('=')[0])) {
    if (script.cookies?.some((p) => (typeof p === 'string' ? p === name : p.test(name)))) deleteCookie(name);
  }
  try {
    script.onRevoke?.();
  } catch {
    /* a broken cleanup must not break the page */
  }
};

/** Adds a script; it loads now if its category is already allowed, otherwise when the visitor allows it. */
export const registerScript = (script: OptionalScript) => {
  registered.set(script.id, script);
  if (hasConsent(script.category)) load(script);
};

/** For tests and hot reload: forgets a script and removes it from the page. */
export const unregisterScript = (id: string) => {
  const script = registered.get(id);
  if (script) unload(script);
  registered.delete(id);
};

export const isScriptLoaded = (id: string) => !!document.getElementById(elementId(id));

subscribeConsent(() => {
  for (const script of registered.values()) {
    if (hasConsent(script.category)) load(script);
    else unload(script);
  }
});
