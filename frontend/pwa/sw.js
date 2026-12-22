// ShopSphere's app service worker (docs/PWA.md): the offline shell, the caches and the update hand-over.
// Built by pwa/vite-plugin.mjs into dist/sw.js, which fills in VERSION and PRECACHE from the build. Plain JavaScript
// with no imports: nothing outside the site runs here (CSP worker-src 'self'). Push notifications have their own
// worker with its own scope (public/firebase-messaging-sw.js); this one never touches push.
//
//   page navigations      network first; offline: the saved app shell, else offline.html
//   /assets/* (hashed)    cache first: a file name never changes content
//   the shell's files     saved at install (PRECACHE), replaced together by the next version
//   Google Fonts          stale-while-revalidate, a few entries
//   public catalog API    network first; only when the network fails, the copy from the last hour, marked as saved
//   everything else       straight to the network, never stored: sign-in, cart, checkout, orders, account, admin,
//                         any request with an Authorization header, and every POST / PUT / PATCH / DELETE
/* eslint-env serviceworker */

const VERSION = '__SW_VERSION__';
const PRECACHE = /* __SW_PRECACHE__ */ [];

const SHELL = `shopsphere-shell-${VERSION}`;
const ASSETS = 'shopsphere-assets';
const FONTS = 'shopsphere-fonts';
const CATALOG = 'shopsphere-catalog';
const OURS = /^shopsphere-/;

const APP_SHELL = '/index.html';
const OFFLINE_PAGE = '/offline.html';
/** A page that doesn't answer in this long is treated as offline, so a bad connection still opens the app. */
const NAVIGATION_TIMEOUT = 6000;
const LIMITS = { [ASSETS]: 120, [FONTS]: 30, [CATALOG]: 60 };
const CATALOG_MAX_AGE = 60 * 60 * 1000;
const SAVED_AT = 'X-ShopSphere-Saved-At';

/** Public, the same for everyone: products, categories, brands, stores, campaigns, the homepage. Read only. */
const CATALOG_API = /\/api\/v1\/(products|categories|brands|stores|campaigns|homepage|banners|testimonials|search\/popular)(\/|\?|$)/;
/** Never stored, even if it looks public. */
const PRIVATE_API = /\/api\/(v\d+\/)?(auth|users|account|orders|cart|wishlist|admin|seller|notifications|messages|chat|coupons|referrals|checkout|payments?|security|audit-logs|consent|onboarding|guide|stock-notifications|recommendations|questions)(\/|\?|$)|\/link-preview|\/view$|\/follow$/;

// ---------- Install, activate, update ----------

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      // Every file or none: a half-saved shell would open a broken app offline. A failed install leaves the
      // previous version in charge and the browser tries again later.
      await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })));
    })(),
  );
  // No skipWaiting here: the new version waits until the page says "Update now" (see the message below), so a
  // customer in the middle of checkout is never switched to new code.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Earlier versions' shells go; the other caches are trimmed by size.
      for (const name of await caches.keys()) {
        if (OURS.test(name) && name.startsWith('shopsphere-shell-') && name !== SHELL) await caches.delete(name);
      }
      await trimAssets();
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/** Hashed files of earlier versions that this version doesn't use, beyond the newest few. */
const trimAssets = async () => {
  const keep = new Set(PRECACHE.map((url) => new URL(url, self.location.origin).href));
  const cache = await caches.open(ASSETS);
  const keys = await cache.keys();
  const extra = keys.filter((req) => !keep.has(req.url));
  for (const req of extra.slice(0, Math.max(0, keys.length - LIMITS[ASSETS]))) await cache.delete(req);
};

const trim = async (name) => {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (const req of keys.slice(0, Math.max(0, keys.length - LIMITS[name]))) await cache.delete(req);
};

// ---------- Requests ----------

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (request.mode === 'navigate') {
    // Files the server sends as they are (the Google sign-in frame, the offline page itself, API pages).
    if (url.origin === self.location.origin && !/^\/(api|socket\.io)\//.test(url.pathname) && !/\.\w{2,5}$/.test(url.pathname)) {
      event.respondWith(navigate(event));
    }
    return;
  }

  // The API, on this site (through a proxy) or on its own: only the public catalog, everything else untouched.
  if (isCatalog(request, url)) return event.respondWith(catalog(request));

  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/assets/')) return event.respondWith(cacheFirst(request, ASSETS));
    if (PRECACHE.includes(url.pathname)) return event.respondWith(precached(request));
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request, FONTS));
  }
});

/** Anything with an account attached, or private by its path, is never stored. */
const isCatalog = (request, url) =>
  CATALOG_API.test(url.pathname + url.search) && !PRIVATE_API.test(url.pathname) && !request.headers.has('Authorization');

const navigate = async (event) => {
  try {
    const preload = event.preloadResponse ? await event.preloadResponse.catch(() => undefined) : undefined;
    if (preload) return preload;
    return await timeout(fetch(event.request), NAVIGATION_TIMEOUT);
  } catch {
    // Offline (or no answer in time): the app itself, which shows what it can and says it is offline.
    const cache = await caches.open(SHELL);
    return (await cache.match(APP_SHELL)) || (await cache.match(OFFLINE_PAGE)) || offlineText();
  }
};

const timeout = (promise, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });

const offlineText = () =>
  new Response('You’re offline. Please check your Internet connection and try again.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });

const precached = async (request) => {
  const hit = await caches.match(request, { cacheName: SHELL, ignoreSearch: true });
  return hit || fetch(request);
};

const cacheFirst = async (request, name) => {
  const cache = await caches.open(name);
  const hit = (await cache.match(request)) || (await caches.match(request, { cacheName: SHELL }));
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache.put(request, res.clone());
    trim(name);
  }
  return res;
};

const staleWhileRevalidate = async (request, name) => {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then(async (res) => {
      if (res.ok && (res.type === 'basic' || res.type === 'cors')) {
        await cache.put(request, res.clone());
        trim(name);
      }
      return res;
    })
    .catch(() => undefined);
  return hit || (await fresh) || Response.error();
};

/**
 * The network always wins. Only when it fails is the copy from the last hour used, with a header that tells the
 * app it is saved, so prices and stock are never shown as current. Answers the server asked not to store are skipped.
 */
const catalog = async (request) => {
  const cache = await caches.open(CATALOG);
  try {
    const res = await fetch(request);
    const control = res.headers.get('Cache-Control') || '';
    if (res.ok && !/no-store|private/i.test(control) && (res.headers.get('Content-Type') || '').includes('application/json')) {
      const body = await res.clone().blob();
      const headers = new Headers(res.headers);
      headers.set(SAVED_AT, String(Date.now()));
      await cache.put(request, new Response(body, { status: res.status, statusText: res.statusText, headers }));
      trim(CATALOG);
    }
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit && Date.now() - Number(hit.headers.get(SAVED_AT) || 0) < CATALOG_MAX_AGE) return hit;
    if (hit) await cache.delete(request);
    throw err;
  }
};
