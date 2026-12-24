# Installable app (PWA)

ShopSphere can be installed from the browser as an app. After installing:

- it sits on the home screen or in the app list, with its own icon;
- it opens in its own window, without the browser bar;
- it starts even without the Internet, and says honestly what needs a connection;
- it updates when the customer chooses to.

It is built with no PWA library. There are three parts:

| Part | Where |
| --- | --- |
| A manifest and icons | `frontend/public` |
| A service worker, built from `frontend/pwa/sw.js` by a small Vite plugin | `frontend/pwa/vite-plugin.mjs` |
| The page side | `frontend/src/pwa/`, `frontend/src/components/pwa/` |

## Files

| File | What |
| --- | --- |
| `public/manifest.webmanifest` | Name, colours, `display: standalone`, start URL, icons, shortcuts (Shop, My orders, Wishlist) |
| `public/icons/icon.svg`, `icon-maskable.svg` | Icon sources: the brand purple, a shopping bag and the S of the logo |
| `public/icons/icon-192.png`, `icon-512.png` | Standard icons (`purpose: any`), rounded corners |
| `public/icons/icon-maskable-192.png`, `icon-maskable-512.png` | Maskable icons: full bleed, with the bag inside the 80% safe zone |
| `public/icons/apple-touch-icon.png` (180), `icon-32.png` | iPhone / iPad home screen; small icon for the offline page |
| `public/offline.html`, `offline.css`, `offline.js` | The offline page, shown when the app itself isn't saved yet. It uses no inline code, because of the CSP |
| `pwa/sw.js` | The service worker's source |
| `pwa/vite-plugin.mjs` | Writes `dist/sw.js` at build time, with the file list and a version |
| `src/pwa/install.ts` | Install prompt (`beforeinstallprompt`), installed / standalone detection, platform, "Not now" |
| `src/pwa/serviceWorker.ts` | Registration, update detection, Update now, one reload |
| `src/pwa/network.ts` | Connection status: offline, server unreachable, back online |
| `src/components/pwa/*` | `InstallAppButton`, `InstallBanner`, `InstallHelpDialog`, `UpdateBanner`, `NetworkStatus`, `OfflineScreen`, `RouteErrorBoundary` |
| `src/styles/pwa.css` | Their styles, light and dark, for desktop and phone |

To change the icons, edit the SVGs and render them to PNG at the same sizes. Any SVG-to-PNG tool works; headless
Chrome works too.

## Service worker

The worker is `/sw.js`, with scope `/`. The push notification worker (`firebase-messaging-sw.js`) has its own scope
(`/firebase-cloud-messaging-push-scope`), so the two never meet.

Only production builds served over HTTPS register it, or `vite preview` on localhost. `npm run dev` never does.

### What is cached, and how

| Requests | Strategy | Cache |
| --- | --- | --- |
| The shell: `index.html`, the entry script and its CSS, the offline page, icons, manifest | Saved at install, all or nothing | `shopsphere-shell-<version>` |
| Page navigations | Network first, with a 6 s timeout. If that fails, the saved app (`index.html`), then `offline.html` | – |
| `/assets/*` (content-hashed, lazy pages included) | Cache first, saved when first used, at most 120 files | `shopsphere-assets` |
| Google Fonts | Stale-while-revalidate, at most 30 entries | `shopsphere-fonts` |
| Public catalog (see below) | Network first. A copy younger than 1 hour is used **only when the network fails**, at most 60 entries | `shopsphere-catalog` |
| Everything else | Straight to the network, never stored | – |

**Public catalog** means GET requests to these, with no `Authorization` header:

- `/api/v1/products`, `/categories`, `/brands`, `/stores`, `/campaigns`, `/homepage`, `/banners`,
  `/testimonials`, `/search/popular`.

A reply with `Cache-Control: no-store` or `private` is skipped. A saved copy carries an `X-ShopSphere-Saved-At`
header, and the connection notice tells the customer that saved prices and stock may have changed.

**Never cached:**

- these API paths: `auth`, `users`, `account`, `orders`, `cart`, `wishlist`, `admin`, `seller`, `notifications`,
  `messages`, `chat`, `coupons`, `referrals`, `checkout`, `payment(s)`, `security`, `audit-logs`, `consent`,
  `onboarding`, `guide`, `stock-notifications`, `recommendations`, `questions`, plus link previews, views and
  follows;
- any request with an `Authorization` header;
- every POST, PUT, PATCH and DELETE (the worker ignores anything but GET);
- Socket.IO.

Tokens never reach Cache Storage. The access token lives in memory, and the refresh cookie is httpOnly.

### Versions and clean-up

The plugin hashes the shell's files and the worker's source into `VERSION`, so any change to the code, CSS or
offline page makes a new worker.

- **Install:** the new worker saves the new shell, then waits. A failed install changes nothing, and the browser
  tries again.
- **Activate:** it deletes older `shopsphere-shell-*` caches, trims the other caches to their limits, turns on
  navigation preload and takes control.
- **Hosting:** `vercel.json` serves `/sw.js` and the manifest with `Cache-Control: no-cache`, so browsers check for a
  new version on each visit. Hashed `/assets` stay immutable.

## Updates

1. An open tab checks for a new version every hour, and when it becomes visible again.
2. When a new worker is installed and waiting, `UpdateBanner` shows: *"A new version of ShopSphere is available.
   Update now to get the latest features."* The buttons are **Update now** and **Later**.
3. **Update now** sends `SKIP_WAITING`. The new worker takes over, and the page reloads **once** on
   `controllerchange`. The reload is guarded: it never happens on the first install, and never twice.
4. The offer is never shown on checkout or on the sign-in, sign-up and verification pages. A version switch
   can't interrupt an order.
5. If the new worker hasn't taken over within 10 s, the banner says to close and reopen the app. Nothing breaks
   meanwhile.
6. A lazy page whose old file is gone after a deploy reloads once to get the new files (`RouteErrorBoundary`,
   remembered per tab).

## Offline behaviour

- **The app opens offline** once it has been opened online. The header, footer, homepage layout and any page
  already visited load from cache. Public lists seen in the last hour show again.
- **A page never opened before** shows the in-app offline screen (`OfflineScreen`). If the app itself isn't
  saved, `offline.html` shows instead. Both have:
  - the heading "You're Currently Offline";
  - "Please check your Internet connection and try again.";
  - a **Retry Connection** button;
  - a note on what is unavailable offline.
- **Actions that need the server fail honestly.** Every API call goes through `api/client.ts`. When there is no
  answer, it throws "You're offline. This needs an Internet connection…" (or "Can't reach the server…" while
  online). The page then shows that error. This covers:
  - signing in and registering;
  - checkout, payment and placing an order;
  - wishlist changes and cart sync.

  None of them ever report success without the server's answer.
- **The connection notice (`NetworkStatus`) shows three states:**
  - *You're offline* — the browser's `offline` event fired;
  - *Can't reach ShopSphere right now* — the device is online, but API calls fail, which is checked against
    `/api/v1/health` with back-off (3 s up to 60 s);
  - *You're back online* — for 4 s.

  `navigator.onLine` alone is never trusted. An `online` event only triggers a health check.

## Installing

| Browser | What the customer sees |
| --- | --- |
| Chrome, Edge, Samsung Internet, Opera (Android, Windows, macOS, Linux, ChromeOS) | **Install app** opens the browser's own prompt (`beforeinstallprompt`, kept until the click). Accepted: "App installed". Dismissed: the banner stays away for 30 days |
| Safari on iPhone / iPad | **Install app** opens step-by-step instructions: Share → Add to Home Screen → Add |
| Firefox, Safari on Mac, others | Only the footer's **Install app**, which explains the browser menu, or bookmarking where installing isn't possible |
| Already installed, or opened from the home screen | Nothing is offered. The footer says "ShopSphere app installed" |

Where it appears:

- a small, closable card on the **homepage**, 8 s after load, never over the cookie banner;
- a row in the **account menu**;
- a button in the **footer**.

"Not now" is remembered for 30 days as `ss_install_dismissed`. It goes to local storage with functional consent,
and lasts for the tab only without it. It is listed in the cookie policy and removed when consent is withdrawn.

Standalone mode is detected with `display-mode: standalone` / `minimal-ui`, or with `navigator.standalone` on iOS.
The theme colour `#5B3DF5` tints the browser UI and title bar. The background `#E3E8F1` is the splash screen
colour. `index.html` carries the manifest link, `apple-touch-icon` and the `apple-mobile-web-app-*` tags for iOS.

## Deployment

- **HTTPS is required.** Vercel provides it, and `localhost` counts as secure for `vite preview`.
- **No new dependency** and **no new environment variable.**
- **`vercel.json`:**
  - `/sw.js` gets `no-cache` and a JavaScript content type;
  - the manifest gets `application/manifest+json` and `no-cache`;
  - icons get one week of caching.

  Static files take precedence over the SPA rewrite, so `/sw.js`, `/offline.html` and `/manifest.webmanifest` are
  served as files.
- **The CSP already allows all of it.** `worker-src 'self'` and `manifest-src 'self'` cover it, and the offline
  page has no inline code.
- **To turn it off,** remove `registerServiceWorker()` from `src/main.jsx` and deploy a `sw.js` that unregisters
  itself. Removing the file alone leaves installed workers running until the browser checks for an update.

## Checking it by hand

1. Run `npm run build && npm run preview`, then open http://localhost:4173. In Chrome DevTools:
   - **Application → Manifest** shows the name, icons and "installable";
   - **Service Workers** shows `sw.js` activated;
   - **Cache Storage** shows the `shopsphere-*` caches.
2. **Install:** use the homepage card or the account menu. The app opens in its own window, and the install
   offer is gone.
3. **Offline:** in DevTools → Network, choose "Offline" and reload.
   - The shop opens, and the connection notice shows.
   - Pages visited before open.
   - A new page shows the offline screen.
   - Sign-in and checkout show the connection error.
   - Back online, the notice says so.
4. **Update:** change something, build and preview again, then return to the open tab.
   - "A new version…" shows.
   - **Update now** reloads once onto the new version.
   - Only one `shopsphere-shell-*` cache is left.
5. **Lighthouse:** the PWA and Best Practices audits.

## Limitations

- No background sync. Nothing is queued while offline: the customer retries once back online. This is deliberate,
  so no order or payment is ever sent later without the customer knowing.
- Product photos (Unsplash, the API's uploads) aren't saved for offline use. Saved pages show without the photos
  they haven't loaded before.
- Admin and seller pages work in the installed app, but their data isn't cached. Offline they show the
  connection error.
- iOS has no install prompt, so customers there install by hand. iOS may also clear a site's caches after weeks
  without use.
- Firefox on desktop can't install sites at all.
