// ShopSphere's push notification service worker (docs/PUSH_NOTIFICATIONS.md).
//
// Firebase Cloud Messaging delivers the server's messages here as standard Web Push. They carry data only
// (backend/src/services/pushNotifications.ts): { notificationId, type, title, body, url, entityId }, all strings.
// This file loads no script of Firebase or anyone else: it reads the message itself, so the pages' strict CSP
// (worker-src 'self') holds and nothing outside the site runs in the background.
//
//   - A tab of the shop is open and visible: it is told, and shows the notification in the page (toast, bell).
//     Nothing is shown here, so the same notification never appears twice.
//   - Otherwise: a system notification. Its tag is the notification's id, so a repeat replaces it.
//   - A click opens the page the notification is about: only a path of this site, never another address.

/* eslint-env serviceworker */

const ICON = '/push-icon-192.png';
const BADGE = '/push-badge-96.png';
const FALLBACK = '/account/notifications';
/** A path of this site: no other site, no protocol, nothing a browser would read differently. */
const SAFE_PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#+:@,]*$/;

const safePath = (url) => (typeof url === 'string' && url.length <= 300 && SAFE_PATH.test(url) ? url : FALLBACK);
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/** FCM's Web Push body: { data: {...}, from, fcmMessageId, ... }. Anything else is ignored. */
const readPush = (event) => {
  try {
    const json = event.data ? event.data.json() : null;
    const data = json && typeof json === 'object' ? (json.data && typeof json.data === 'object' ? json.data : json) : null;
    if (!data || !data.title) return null;
    return {
      notificationId: text(data.notificationId, 64),
      type: text(data.type, 40),
      title: text(data.title, 80),
      body: text(data.body, 180),
      url: safePath(data.url),
      entityId: text(data.entityId, 64),
    };
  } catch {
    return null;
  }
};

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  const push = readPush(event);
  if (!push) return;
  event.waitUntil(
    (async () => {
      const open = (await windows()).filter((c) => c.visibilityState === 'visible');
      if (open.length) {
        // The page shows it (and only once: it knows which ones it has shown).
        for (const client of open) client.postMessage({ source: 'shopsphere-push', kind: 'received', push });
        return;
      }
      await self.registration.showNotification(push.title, {
        body: push.body,
        icon: ICON,
        badge: BADGE,
        tag: push.notificationId || undefined,
        data: { url: push.url, notificationId: push.notificationId, type: push.type },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Checked again: whatever is in the notification, only a page of this site opens.
  const path = safePath(event.notification.data && event.notification.data.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await windows();
      const tab = all.find((c) => c.focused) || all.find((c) => c.visibilityState === 'visible') || all[0];
      if (tab) {
        // The app moves there itself, without loading the page again; focus first, so it is in front.
        await tab.focus().catch(() => {});
        tab.postMessage({ source: 'shopsphere-push', kind: 'open', url: path });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
