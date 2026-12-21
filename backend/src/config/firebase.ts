import type { Messaging } from 'firebase-admin/messaging';

// Firebase Cloud Messaging, for push notifications (services/pushNotifications.ts, docs/PUSH_NOTIFICATIONS.md).
// The service account stays on the server: nothing of it ever goes to a page. Without it push notifications are
// simply off, and everything else works as before.
//
//   FIREBASE_SERVICE_ACCOUNT   the service account's JSON file, as it is or base64-encoded; or instead:
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (with \n for its line breaks)
//   PUSH_NOTIFICATIONS=off     switches them off even when the credentials are there

interface Credentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

const fromJson = (raw: string): Credentials | null => {
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const json = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string };
    return json.project_id && json.client_email && json.private_key
      ? { projectId: json.project_id, clientEmail: json.client_email, privateKey: json.private_key }
      : null;
  } catch {
    return null;
  }
};

const credentials = (): Credentials | null => {
  const { FIREBASE_SERVICE_ACCOUNT: json, FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail, FIREBASE_PRIVATE_KEY: key } = process.env;
  if (json?.trim()) return fromJson(json);
  if (projectId && clientEmail && key) return { projectId, clientEmail, privateKey: key.replace(/\\n/g, '\n') };
  return null;
};

/** Whether push notifications can be sent at all. */
export const isPushConfigured = () => process.env.PUSH_NOTIFICATIONS?.trim().toLowerCase() !== 'off' && credentials() !== null;

let started: Promise<Messaging | null> | null = null;

/**
 * Firebase's messaging, started at the first use. null when it isn't set up or couldn't start: then the reason is
 * logged once (never the key), and no push is sent until the server restarts.
 */
export const firebaseMessaging = () =>
  (started ??= (async () => {
    const found = isPushConfigured() ? credentials() : null;
    if (!found) return null;
    try {
      const { cert, getApps, initializeApp } = await import('firebase-admin/app');
      const { getMessaging } = await import('firebase-admin/messaging');
      const app = getApps().find((a) => a.name === 'shopsphere') ?? initializeApp({ credential: cert(found), projectId: found.projectId }, 'shopsphere');
      return getMessaging(app);
    } catch (err) {
      console.error('[push] Firebase could not be started, push notifications are off:', (err as Error).message.split('\n')[0]);
      return null;
    }
  })());

/** Prints at startup whether push notifications are on, like the email check. */
export const describePush = () => {
  if (process.env.PUSH_NOTIFICATIONS?.trim().toLowerCase() === 'off') return console.log(' ℹ️  Push notifications: switched off (PUSH_NOTIFICATIONS=off).');
  if (process.env.FIREBASE_SERVICE_ACCOUNT?.trim() && !credentials()) return console.warn(' ⚠️  Push notifications: FIREBASE_SERVICE_ACCOUNT could not be read.');
  if (!credentials()) return console.log(' ℹ️  Push notifications: off (no Firebase credentials, see docs/PUSH_NOTIFICATIONS.md).');
  console.log(' ✅ Push notifications: Firebase is set up.');
};
