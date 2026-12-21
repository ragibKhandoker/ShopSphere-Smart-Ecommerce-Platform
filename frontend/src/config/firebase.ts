// The Firebase web app, for push notifications (docs/PUSH_NOTIFICATIONS.md). These values are public by design:
// they name the Firebase project and only let a browser ask for its own push token. The server's service account
// is never here. Missing values: push notifications are shown as not available on this site, nothing else changes.
//
// Firebase Console > Project settings > General > Your apps > Web app (config), and
// Project settings > Cloud Messaging > Web Push certificates (VITE_FIREBASE_VAPID_KEY).

const env = import.meta.env;
const read = (value: string | undefined) => (value ?? '').trim();

export const FIREBASE_CONFIG = {
  apiKey: read(env.VITE_FIREBASE_API_KEY),
  authDomain: read(env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: read(env.VITE_FIREBASE_PROJECT_ID),
  messagingSenderId: read(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: read(env.VITE_FIREBASE_APP_ID),
};

/** The public key of the project's Web Push certificate. */
export const FIREBASE_VAPID_KEY = read(env.VITE_FIREBASE_VAPID_KEY);

/** Every value a browser needs to get a push token (authDomain is optional for messaging). */
export const isFirebaseConfigured = () =>
  Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.messagingSenderId && FIREBASE_CONFIG.appId && FIREBASE_VAPID_KEY);

/** The site's own service worker (public/firebase-messaging-sw.js), and the scope Firebase uses for it. */
export const PUSH_WORKER = '/firebase-messaging-sw.js';
export const PUSH_SCOPE = '/firebase-cloud-messaging-push-scope';
