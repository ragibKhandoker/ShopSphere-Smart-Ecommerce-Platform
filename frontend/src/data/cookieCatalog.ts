// Every cookie and browser storage key ShopSphere uses, by consent category. The preferences panel and the
// Cookie Policy page both read this list, so they can't disagree. Keep it true: add a line whenever the code
// starts storing something, and remove it when it stops (docs/COOKIE_CONSENT.md).
import type { ConsentCategory } from '@shopsphere/shared';
import { CONSENT_MAX_AGE_DAYS } from '../config/consent.ts';

export type StorageKind = 'Cookie' | 'Local storage' | 'Session storage' | 'IndexedDB' | 'Service worker' | 'Third-party';

export interface StorageItem {
  name: string;
  kind: StorageKind;
  purpose: string;
  /** How long it stays. */
  duration: string;
  /** Set by ShopSphere (first-party) or by another service. */
  party: 'First-party' | 'Third-party';
}

export interface CookieCategory {
  id: ConsentCategory;
  title: string;
  summary: string;
  /** What changes for the visitor when it is off. */
  whenOff: string;
  items: StorageItem[];
}

export const COOKIE_CATEGORIES: CookieCategory[] = [
  {
    id: 'necessary',
    title: 'Strictly necessary',
    summary:
      'Needed for the shop to work: signing in securely, keeping your cart, checking out and remembering this choice. They can’t be switched off.',
    whenOff: 'Always on.',
    items: [
      {
        name: 'ss_refresh',
        kind: 'Cookie',
        purpose: 'Keeps you signed in and renews your session securely. HttpOnly: page scripts can’t read it.',
        duration: 'Until you close the browser, or up to 7 days with “Keep me signed in”',
        party: 'First-party',
      },
      {
        name: 'ss_device',
        kind: 'Cookie',
        purpose: 'Recognises this browser at sign-in, for new-device alerts and trusted devices. HttpOnly.',
        duration: '180 days',
        party: 'First-party',
      },
      {
        name: 'ss_consent',
        kind: 'Cookie',
        purpose: 'Remembers your cookie choices: a random id, your choices, when you made them and the policy version.',
        duration: `${CONSENT_MAX_AGE_DAYS} days`,
        party: 'First-party',
      },
      { name: 'ss_cart', kind: 'Local storage', purpose: 'The items in your shopping cart.', duration: 'Until you empty the cart', party: 'First-party' },
      { name: 'ss_cart_sync', kind: 'Local storage', purpose: 'Keeps the cart here the same as the one in your account, once you have signed in.', duration: 'Until you clear it', party: 'First-party' },
      {
        name: 'ss_session',
        kind: 'Local storage',
        purpose: 'Notes that this browser has a session to restore (holds no password or token).',
        duration: 'Until you sign out',
        party: 'First-party',
      },
      {
        name: 'ss_referral',
        kind: 'Local storage',
        purpose: 'The invitation link of a friend you opened, so that you get your coupon when you sign up.',
        duration: 'Until you sign up, or up to 30 days',
        party: 'First-party',
      },
      {
        name: 'ss_checkout_code, ss_order_note',
        kind: 'Session storage',
        purpose: 'The coupon code and order note you entered, while you check out.',
        duration: 'Until you close the tab',
        party: 'First-party',
      },
      {
        name: 'ss_guide',
        kind: 'Session storage',
        purpose: 'Where you are in the “How It Works” guides while you aren’t signed in.',
        duration: 'Until you sign in or close the tab',
        party: 'First-party',
      },
      {
        name: 'ss_pending_signup, ss_pending_reset, ss_pending_two_factor, ss_pending_restore, ss_account_closed, ss_signin_pause, ss_wishlist_wanted',
        kind: 'Session storage',
        purpose: 'Where you are in signing up, resetting a password, a two-step sign-in or keeping a closed account, and the item to save after you sign in.',
        duration: 'Until you close the tab',
        party: 'First-party',
      },
      {
        name: 'ss_push',
        kind: 'Local storage',
        purpose: 'Only if you turn on push notifications: which account turned them on in this browser and its device id, so they keep working after the push token is renewed.',
        duration: 'Until you turn them off',
        party: 'First-party',
      },
      {
        name: 'firebase-messaging-sw.js, firebase-messaging-database, firebase-installations-database',
        kind: 'Service worker',
        purpose:
          'Only if you turn on push notifications: the shop’s own service worker that shows them, and the push token Firebase Cloud Messaging (Google) gives this browser, kept by Firebase’s script in IndexedDB.',
        duration: 'Until you turn push notifications off',
        party: 'First-party',
      },
      {
        name: 'sw.js, shopsphere-shell-*, shopsphere-assets, shopsphere-fonts, shopsphere-catalog',
        kind: 'Service worker',
        purpose:
          'Lets the shop open quickly and offline, and installs it as an app: the shop’s own files, its fonts, and public product and category lists for up to an hour, used only when you’re offline. Never your account, cart, orders or anything you type.',
        duration: 'Until a new version replaces it, or you clear the site’s data',
        party: 'First-party',
      },
      {
        name: 'ss_chunk_reload',
        kind: 'Session storage',
        purpose: 'After a new version of the shop goes live, loads the page once more to get its new files, and only once.',
        duration: 'Until you close the tab',
        party: 'First-party',
      },
      {
        name: 'Error reports (Sentry)',
        kind: 'Third-party',
        purpose:
          'When something breaks, a report goes to our error monitoring service (Sentry) so we can fix it: what went wrong, the page, your browser, and the last few steps before it (e.g. “added to cart”), with your account’s number and role if you’re signed in. Never your name, email, address, phone, passwords, payment details or what you type. Sets no cookies and stores nothing on your device.',
        duration: 'Nothing stored on your device',
        party: 'Third-party',
      },
      {
        name: 'Google Sign-In (accounts.google.com)',
        kind: 'Third-party',
        purpose: 'Loaded only on the sign-in and sign-up pages for “Continue with Google”. Google may set its own cookies under its privacy policy.',
        duration: 'Set by Google',
        party: 'Third-party',
      },
    ],
  },
  {
    id: 'functional',
    title: 'Functional',
    summary: 'Remember your preferences on this device, such as night mode and your recent searches.',
    whenOff: 'Your theme and recent searches apply to this visit only and aren’t saved.',
    items: [
      { name: 'shopsphere-theme', kind: 'Local storage', purpose: 'Day or night mode, as you last chose it.', duration: 'Until you change it or withdraw consent', party: 'First-party' },
      {
        name: 'ss_recent_searches',
        kind: 'Local storage',
        purpose: 'Your last searches when you’re not signed in (signed-in searches are kept in your account).',
        duration: 'Until you clear them or withdraw consent',
        party: 'First-party',
      },
      {
        name: 'ss_install_dismissed',
        kind: 'Local storage',
        purpose: 'When you chose “Not now” on the offer to install the app, so it isn’t shown again for 30 days. Without consent it lasts for this tab only.',
        duration: '30 days, or until you withdraw consent',
        party: 'First-party',
      },
    ],
  },
  {
    id: 'analytics',
    title: 'Analytics',
    summary:
      'Count searches and store visits anonymously, so sellers can see popular searches and how many people visit their store. No third-party analytics service is used.',
    whenOff: 'Your searches and store visits aren’t counted.',
    items: [
      {
        name: 'ss_guest',
        kind: 'Cookie',
        purpose: 'A random, signed id so one visitor’s searches and visits are counted only once. HttpOnly; removed when you withdraw consent.',
        duration: '30 days',
        party: 'First-party',
      },
    ],
  },
  {
    id: 'marketing',
    title: 'Marketing',
    summary:
      'Would allow advertising and remarketing services. ShopSphere uses none today: if any is added, it will be listed here and will only load with your permission.',
    whenOff: 'No advertising cookies are ever set.',
    items: [],
  },
];
