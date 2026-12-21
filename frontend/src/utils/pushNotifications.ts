// Push notifications in this browser (docs/PUSH_NOTIFICATIONS.md): whether they can work here, turning them on
// and off, keeping the token fresh, and what the service worker (public/firebase-messaging-sw.js) tells the page.
//
// Firebase's web SDK is loaded only when it is needed (turning them on, or checking the token of a browser where
// they are on), never on a page that doesn't use it. The server decides whose device it is from the session;
// this file only remembers, in ss_push, which account turned them on here and which device that was.
import type { FirebaseApp } from 'firebase/app';
import type { Messaging } from 'firebase/messaging';
import { ApiError } from '../api/client.ts';
import { pushApi } from '../api/pushApi.ts';
import { FIREBASE_CONFIG, FIREBASE_VAPID_KEY, isFirebaseConfigured, PUSH_SCOPE, PUSH_WORKER } from '../config/firebase.ts';
import type { PushStatus } from '../types/push.ts';

// ---------- What this browser remembers ----------

const KEY = 'ss_push';

export interface PushResult {
  ok: boolean;
  at: string;
  message: string;
}

interface Saved {
  /** The account that turned them on in this browser. Kept after signing out, so they come back on at the next sign-in. */
  userId: string;
  /** The device on the server, and the token it was registered with, while signed in. */
  deviceId?: string;
  token?: string;
  /** How the last attempt to turn them on went, for the settings page. */
  last?: PushResult;
}

const read = (): Saved | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    return saved && typeof saved.userId === 'string' ? saved : null;
  } catch {
    return null;
  }
};
const write = (saved: Saved | null) => {
  try {
    if (saved) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage full or blocked: they still work until the next visit.
  }
};
/** This account's, or nothing. */
export const savedPush = (userId: string) => {
  const saved = read();
  return saved?.userId === userId ? saved : null;
};
const result = (ok: boolean, message: string): PushResult => ({ ok, at: new Date().toISOString(), message });

// ---------- Can they work here? ----------

export type PushSupport = 'supported' | 'unsupported' | 'unconfigured' | 'insecure';

let support: Promise<PushSupport> | null = null;

/**
 * 'insecure': not HTTPS (localhost counts as secure). 'unsupported': the browser has no Web Push (e.g. Safari on
 * an iPhone outside a Home Screen app) or blocks it. 'unconfigured': this site has no Firebase settings.
 */
export const pushSupport = () =>
  (support ??= (async (): Promise<PushSupport> => {
    if (typeof window === 'undefined') return 'unsupported';
    if (!window.isSecureContext) return 'insecure';
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
    if (!isFirebaseConfigured()) return 'unconfigured';
    try {
      const { isSupported } = await import('firebase/messaging');
      return (await isSupported()) ? 'supported' : 'unsupported';
    } catch {
      return 'unsupported';
    }
  })());

/** What the browser allows: 'granted', 'denied', or 'default' (not asked yet). */
export const pushPermission = (): NotificationPermission => ('Notification' in window ? Notification.permission : 'denied');

/** Tells when the permission is changed in the browser's settings, where the browser says so. */
export const watchPermission = (changed: () => void) => {
  let status: PermissionStatus | null = null;
  let stopped = false;
  navigator.permissions
    ?.query({ name: 'notifications' })
    .then((s) => {
      if (stopped) return;
      status = s;
      s.addEventListener('change', changed);
    })
    .catch(() => {});
  return () => {
    stopped = true;
    status?.removeEventListener('change', changed);
  };
};

// ---------- Firebase, when needed ----------

let messaging: Promise<Messaging> | null = null;
const firebase = () =>
  (messaging ??= (async () => {
    const [{ getApps, initializeApp }, { getMessaging }] = await Promise.all([import('firebase/app'), import('firebase/messaging')]);
    const app: FirebaseApp = getApps().find((a) => a.name === 'shopsphere') ?? initializeApp(FIREBASE_CONFIG, 'shopsphere');
    return getMessaging(app);
  })().catch((err) => {
    messaging = null;
    throw err;
  }));

const WORKER_WAIT_MS = 10_000;

/** The site's service worker, active. */
const worker = async () => {
  const registration = await navigator.serviceWorker.register(PUSH_WORKER, { scope: PUSH_SCOPE });
  if (registration.active) return registration;
  const starting = registration.installing ?? registration.waiting;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The service worker did not start')), WORKER_WAIT_MS);
    starting?.addEventListener('statechange', () => {
      if (starting.state === 'activated') {
        clearTimeout(timer);
        resolve();
      } else if (starting.state === 'redundant') {
        clearTimeout(timer);
        reject(new Error('The service worker could not be installed'));
      }
    });
    if (!starting) {
      clearTimeout(timer);
      resolve();
    }
  });
  return registration;
};

/** This browser's push token: the same one, or a new one when Firebase renewed it. */
const browserToken = async () => {
  const { getToken } = await import('firebase/messaging');
  return getToken(await firebase(), { vapidKey: FIREBASE_VAPID_KEY, serviceWorkerRegistration: await worker() });
};

/** Forgets the token in Firebase and in the browser, so nothing more reaches this browser through it. */
const forgetToken = async () => {
  try {
    const { deleteToken } = await import('firebase/messaging');
    await deleteToken(await firebase());
  } catch {
    // Firebase unreachable: at least the browser's subscription goes.
    try {
      const registration = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
    } catch {
      // Nothing to forget.
    }
  }
};

// ---------- Turning them on and off ----------

export class PushProblem extends Error {
  constructor(
    message: string,
    readonly reason: 'denied' | 'dismissed' | 'unsupported' | 'failed',
  ) {
    super(message);
  }
}

const withTimeout = <T,>(work: Promise<T>, ms: number) =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/**
 * Asks for the browser's permission (only if it was never asked: a "Block" is never asked again), gets the token
 * and registers it for the signed-in account. Must run from a click: browsers only ask then.
 */
export const enablePush = async (userId: string): Promise<PushStatus> => {
  if ((await pushSupport()) !== 'supported') throw new PushProblem('Push notifications are not available in this browser.', 'unsupported');
  let permission = pushPermission();
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission === 'denied') throw new PushProblem('Notifications are blocked for this site in your browser settings.', 'denied');
  if (permission !== 'granted') throw new PushProblem('You closed the browser’s question without allowing notifications.', 'dismissed');
  try {
    const token = await withTimeout(browserToken(), 20_000);
    const { push, device } = await pushApi.register({ token, platform: 'web' });
    write({ userId, deviceId: device.id, token, last: result(true, `Turned on for ${device.deviceName}`) });
    return push;
  } catch (err) {
    const message = err instanceof ApiError ? err.message : 'Couldn’t reach the push service. Check your connection and try again.';
    write({ ...(savedPush(userId) ?? { userId }), last: result(false, message) });
    throw new PushProblem(message, 'failed');
  }
};

/** Turns them off in this browser: the server stops sending to it, and the token is forgotten. */
export const disablePush = async (userId: string): Promise<PushStatus | null> => {
  const saved = savedPush(userId);
  let status: PushStatus | null = null;
  if (saved?.deviceId) {
    try {
      status = (await pushApi.remove(saved.deviceId)).push;
    } catch (err) {
      // Gone already (switched off on another device, or the token expired): that is what was wanted.
      if (!(err instanceof ApiError && err.code === 'NOT_FOUND')) throw err;
    }
  }
  write(null);
  await forgetToken();
  return status;
};

/** After it was switched off from the device list: this browser forgets it too. */
export const forgetPushDevice = async (userId: string, deviceId: string) => {
  if (savedPush(userId)?.deviceId !== deviceId) return;
  write(null);
  await forgetToken();
};

let synced = '';

/**
 * At sign-in and on every visit: where they were turned on, the token is checked (Firebase renews it from time
 * to time) and registered again when it changed, or when this is a new session. Where the permission was taken
 * away in the browser, they are switched off on the server too. Quiet: a failure is tried at the next visit.
 */
export const syncPush = async (userId: string) => {
  const saved = savedPush(userId);
  if (!saved || synced === userId) return;
  synced = userId;
  try {
    if (pushPermission() !== 'granted') {
      if (saved.deviceId) await pushApi.remove(saved.deviceId).catch(() => {});
      write(null);
      return;
    }
    if ((await pushSupport()) !== 'supported') return;
    const { push } = await pushApi.status();
    if (!push.configured) return;
    const token = await withTimeout(browserToken(), 20_000);
    const mine = push.devices.find((d) => d.id === saved.deviceId);
    if (mine?.current && token === saved.token) return;
    const { device } = await pushApi.register({ token, platform: 'web' });
    write({ userId, deviceId: device.id, token, last: saved.last });
  } catch {
    synced = '';
  }
};

/**
 * Before signing out: this browser stops getting the account's notifications at once. The server would stop
 * anyway (the device belongs to the session that ends), this makes it immediate. Remembers that the account
 * wanted them, so they come back on when it signs in here again. Never throws, never waits long.
 */
export const pushBeforeSignOut = async (userId: string | undefined) => {
  synced = '';
  const saved = userId ? savedPush(userId) : null;
  if (!saved?.deviceId) return;
  write({ userId: saved.userId, last: saved.last });
  await withTimeout(
    Promise.allSettled([pushApi.remove(saved.deviceId), forgetToken()]),
    3_000,
  ).catch(() => {});
};

// ---------- From the service worker ----------

/** A path of this site only, like the server and the service worker check. */
const SAFE_PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#+:@,]*$/;
export const safePushPath = (url: unknown) => (typeof url === 'string' && url.length <= 300 && SAFE_PATH.test(url) ? url : null);

interface WorkerMessage {
  source?: string;
  kind?: 'received' | 'open';
  url?: unknown;
}

/**
 * received: a push came while this tab is visible (the service worker showed nothing): show it in the page.
 * open: a system notification was clicked: go to its page in this tab.
 */
export const listenToPushWorker = ({ received, open }: { received: () => void; open: (path: string) => void }) => {
  if (!('serviceWorker' in navigator)) return () => {};
  const onMessage = (event: MessageEvent<WorkerMessage>) => {
    if (event.origin && event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== 'shopsphere-push') return;
    if (data.kind === 'received') received();
    else if (data.kind === 'open') {
      const path = safePushPath(data.url);
      if (path) open(path);
    }
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  navigator.serviceWorker.startMessages();
  return () => navigator.serviceWorker.removeEventListener('message', onMessage);
};
