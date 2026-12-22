# Content-Security-Policy & security headers

ShopSphere has two origins, and each sends its own headers:

| What | Hosted on | Headers set in | Made by |
|---|---|---|---|
| The shop's pages (React, Vite build: static files) | Vercel | `frontend/vercel.json` | `frontend/security-headers.mjs` → `npm run headers:write` |
| The API (JSON, product photos, Socket.IO) | Render | Express middleware | `backend/src/config/security.ts`, `backend/src/middleware/securityHeaders.ts` |

Admins can see both live under **Admin → Security headers** (`/admin/security`). The page checks the headers this site
was actually served with, shows the API's settings, and lists the violations browsers have reported.

## 1. The frontend policy

The strict policy of the shop's pages (`strictPolicy()` in `frontend/security-headers.mjs`), with `VITE_API_URL=https://api.example.com`:

```
default-src 'self';
script-src  'self';
style-src   'self' https://fonts.googleapis.com;
font-src    'self' https://fonts.gstatic.com;
img-src     'self' blob: https:;
connect-src 'self' https://api.example.com wss://api.example.com
            https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com;
frame-src   'self';
worker-src 'self'; manifest-src 'self'; media-src 'none'; object-src 'none';
frame-ancestors 'none'; base-uri 'self'; form-action 'self';
upgrade-insecure-requests;                       (enforced mode on HTTPS only)
report-uri https://api.example.com/api/v1/security/csp-report
```

| Directive | Why it is set this way |
|---|---|
| `default-src 'self'` | Anything not listed below may only come from the shop's own origin. |
| `script-src 'self'` | The Vite bundle (`/assets/*.js`) and `public/theme-init.js` (the dark-mode script that runs before the first paint, moved out of `index.html` so it isn't inline). Nothing else: Google's script runs only on the sign-in frame page (below). **No `'unsafe-inline'`, no `'unsafe-eval'`, no nonce, no hash.** |
| `style-src` | The bundle's CSS and the Google Fonts stylesheet. No `'unsafe-inline'`: the app has no `<style>` elements and no `style="…"` in HTML. React's `style={…}` props are set through the DOM (CSSOM), which CSP doesn't restrict. |
| `font-src` | Self and Google Fonts' files. `data:` is gone: no font uses it. |
| `img-src 'self' blob: https:` | `blob:` = previews of photos picked for upload (`URL.createObjectURL`). `https:` is a **documented exception** to "no wildcards": admins add product photos by link from any HTTPS site (product form → image link), and banners and avatars come from Unsplash, Cloudinary and Google. Images can't run code or read the page. `data:` is gone: the favicon is now `public/favicon.svg`. |
| `connect-src` | The shop itself and the API's exact origin over HTTPS and WSS (fetch and Socket.IO), and Firebase's two push token endpoints, which the Firebase web SDK calls only when a user turns on [push notifications](PUSH_NOTIFICATIONS.md). With `VITE_SENTRY_DSN` set, also Sentry's ingest origin for [error reports](MONITORING.md). Also in the earlier policy kept during the roll-out. |
| `frame-src 'self'` | Only the shop's own Google sign-in frame page. |
| `worker-src 'self'` | The shop's own push service worker, `public/firebase-messaging-sw.js`. It imports no script, Firebase's included. |
| `object-src 'none'`, `media-src 'none'` | No plugins, audio or video in the shop. |
| `frame-ancestors 'none'` | No site may frame the shop (clickjacking). Same as `X-Frame-Options: DENY`, for modern browsers. |
| `base-uri 'self'` | An injected `<base>` can't redirect relative URLs. |
| `form-action 'self'` | Forms can only post to the shop. All forms are sent with `fetch`; none posts away. |
| `upgrade-insecure-requests` | Turns any stray `http://` request into HTTPS. Only in the enforced policy on HTTPS (browsers ignore it in a Report-Only policy). |
| `report-uri` | Where browsers report violations. `report-to` (the Reporting API) is left out on purpose: when it is present Chrome ignores `report-uri` and queues the reports for batched delivery, and in testing (Chrome, local HTTP) they were queued but never delivered. `report-uri` is sent at once by every browser. The endpoint already accepts the Reporting API format, so `report-to` can be added once it is verified on the live site. |

### Google sign-in: an isolated frame page

Google's sign-in script (GIS) draws its button with a `<style>` element and `style="…"` attributes. Under the
strict policy those are refused and the button breaks (verified: it rendered as a large unstyled blank area). GIS
offers no hash or nonce mechanism that works on a static page, so instead of adding `'unsafe-inline'` to the shop's
pages, the button lives on its own page:

- `public/google-signin.html` + `google-signin.js` + `google-signin.css`: loads GIS, draws the button and sends the
  result to the parent page with `postMessage`, addressed to the site's own origin only.
- `src/components/auth/GoogleButton.tsx` shows it in a same-origin `<iframe>` and accepts messages only from that
  frame and that origin. The credential still goes to `POST /api/v1/auth/google` exactly as before: no auth logic changed.
- That page has its own policy, always enforced:

  ```
  default-src 'none'; script-src 'self' https://accounts.google.com/gsi/client;
  style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: https:;
  connect-src https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; object-src 'none';
  frame-ancestors 'self'; base-uri 'none'; form-action 'none'
  ```

  plus `X-Frame-Options: SAMEORIGIN` (only the shop may frame it). **Justification for its `style-src
  'unsafe-inline'`:** the page has no content of its own and shows nothing from visitors, the URL or the API, so there
  is nothing to inject styles into; scripts there stay strict (no inline, no eval). `data:` images are used by GIS's
  button.

Popups: `Cross-Origin-Opener-Policy: same-origin-allow-popups` on the shop keeps Google's sign-in popup working.

### Why there is no nonce

A nonce must be new on every response and written into the HTML by the server that sends it. The shop's HTML is a
static file served by Vercel's CDN, so there is no server to do that, and a fixed "nonce" in the file would be worth
nothing. It isn't needed either: **the shop has no inline script or style at all**. A nonce made by the API would not
help: the API's response headers have no effect on the pages Vercel serves.

If an inline script ever becomes unavoidable, use a `'sha256-…'` hash of exactly that script, not `'unsafe-inline'`.

### Report-Only roll-out

`CSP_REPORT_ONLY` (frontend build environment) picks the mode:

| `CSP_REPORT_ONLY` | `Content-Security-Policy` (enforced) | `Content-Security-Policy-Report-Only` |
|---|---|---|
| `true` (default) | the earlier policy (still has `style-src 'unsafe-inline'`, `data:`; `'self'` added to `frame-src` for the sign-in frame) | the strict policy |
| `false` | the strict policy | — |

So turning on the roll-out never loosens what is blocked today. Browsers report what the strict policy *would* block to
the API, and the admin page lists it. When only expected or harmless reports (browser extensions are already filtered
out) arrive for a while, switch to enforced:

```bash
cd frontend
VITE_API_URL=https://<your-api>.onrender.com CSP_REPORT_ONLY=false npm run headers:write
git add vercel.json && git commit -m "Enforce strict CSP"     # then deploy
```

To go back, write again with `CSP_REPORT_ONLY=true`.

### Why `vercel.json` is generated

Vercel reads headers from `vercel.json` before the build runs, so the file must already hold the right values when it is
committed. `npm run headers:write` writes them from `security-headers.mjs` with the settings in the environment and in
`.env` / `.env.production`. `npm run build` runs `headers:check` first: it warns (it doesn't fail the deploy) when
`vercel.json` differs from what those settings would produce. Set `CSP_STRICT_CHECK=true` in Vercel to make it fail
instead.

**Set `VITE_API_URL` when writing the file for the live site.** Without it, `connect-src` falls back to
`https://*.onrender.com wss://*.onrender.com` (what the site allowed before) and no reports are sent; the script warns.
The `vercel.json` in the repository was written without it, because the live API address isn't in the repository.

## 2. The other frontend headers

| Header | Value | What it does |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Browsers use a file only as the type it is served as: a text upload can't be run as a script. |
| `X-Frame-Options` | `DENY` | No framing, for browsers that don't know `frame-ancestors`. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Other sites see `https://shop…/` only, never the path (order numbers, search terms). |
| `Permissions-Policy` | `accelerometer=(), autoplay=(), browsing-topics=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=(), xr-spatial-tracking=()` | Turns off browser features the shop never uses, for the page and every frame in it. If a feature is needed later (e.g. `payment` for the Payment Request API), allow it for the origins that need it: `payment=(self "https://pay.example")`. |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups` | Windows from other sites can't reach this one. Not `same-origin`: Google sign-in's popup must report back to the page that opened it. |
| `Cross-Origin-Resource-Policy` | `same-origin` | Other sites can't embed the shop's files. |
| `Strict-Transport-Security` | sent by Vercel | Vercel adds `max-age=63072000` on its HTTPS domains. Not repeated in `vercel.json`. |
| `Cross-Origin-Embedder-Policy` | not sent | It would require every cross-origin image and frame to opt in with CORP/CORS: product photos from other sites and Google's iframe don't, so it would break them. Nothing in the shop needs cross-origin isolation (no `SharedArrayBuffer`). |

## 3. The API's headers

Every response, errors and rate-limit refusals included (`securityHeaders()` runs first in `app.js`):

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; report-uri /api/v1/security/csp-report` | The API serves JSON and photos, never pages. If a browser is tricked into opening a response as a page, nothing can run, load or frame it. Always enforced: it can't break anything. |
| `X-Content-Type-Options` | `nosniff` | As above. |
| `X-Frame-Options` | `DENY` | As above. |
| `Referrer-Policy` | `no-referrer` | Stricter than the frontend's: an API response never links anywhere. |
| `Permissions-Policy` | the same list as the frontend | |
| `Cross-Origin-Opener-Policy` | `same-origin` | No page here opens popups. |
| `Cross-Origin-Resource-Policy` | `same-origin` | Other sites can't embed API responses. The two photo routes (`/api/uploads/products/*`, `/api/users/:id/photo`) send `cross-origin` themselves, so the shop on Vercel can still show them. `fetch` calls use CORS (`config/cors.ts`) and aren't affected. |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Production only (`NODE_ENV=production`), and only on HTTPS requests (`req.secure`, which needs `TRUST_PROXY` right behind Render's proxy). Never on `http://localhost`. |
| `X-Powered-By` | removed | |

Socket.IO's handshake goes through the same Express app, so it gets the same headers; its CORS rules are unchanged.

### HSTS settings (backend)

| Variable | Default | Meaning |
|---|---|---|
| `ENABLE_HSTS` | on in production | `false` turns it off (e.g. a production build on plain HTTP), `true` forces it on elsewhere (still HTTPS requests only) |
| `HSTS_MAX_AGE` | `31536000` (1 year) | seconds |
| `HSTS_INCLUDE_SUBDOMAINS` | `true` | `false` if the API's domain has subdomains that aren't HTTPS |
| `HSTS_PRELOAD` | `false` | `true` adds `preload`, only together with `includeSubDomains` and a max-age of a year or more. Only for a domain you own and have submitted to hstspreload.org on purpose: removal takes months. Never for `*.onrender.com`. |

## 4. Violation reports

`POST /api/v1/security/csp-report` (no sign-in: browsers send it). Accepts both formats browsers use:

- `report-uri`: `Content-Type: application/csp-report`, `{"csp-report": {"document-uri", "blocked-uri", "effective-directive", …}}`
- Reporting API (`report-to`): `Content-Type: application/reports+json`, `[{"type": "csp-violation", "body": {"documentURL", "blockedURL", "effectiveDirective", …}}]`

Built not to be worth abusing:

- **16 KB** body limit (413 beyond), at most 20 reports per request, unknown shapes refused with 400.
- **Rate limit** per IP: `CSP_REPORT_RATE_LIMIT` (default 100 per 15 minutes).
- Only reports **about this shop's pages** are kept: the page's origin must be in `CLIENT_URL` (or local in
  development) or the API itself. Reports caused by browser extensions are dropped.
- **Nothing personal is stored**: addresses are cut to origin + path (query strings and fragments can hold tokens or
  emails), and the code sample, the policy text, the referrer, the user agent and the IP address are never kept.
- **One record per kind** of violation with a count: a page that breaks the policy a million times is one record.
- At most `CSP_REPORT_MAX_DISTINCT` kinds (default 500); each is removed `CSP_REPORT_RETENTION_DAYS` (default 30) after
  it was last seen (MongoDB TTL index).
- The reply is always `204`, kept or not.
- The server log gets one line per *new* kind (`[csp] Would block script-src-elem: https://… on https://…/cart`).

`GET /api/v1/security/csp-reports` (admins only, never cached): the list with filters (`search`, `directive`,
`disposition=enforce|report`, paging), totals and the API's header settings. Shown on **Admin → Security headers**.

## 5. Environment variables

**Frontend** (Vercel project settings, or the shell when running `npm run headers:write`). None of them is put in the
browser bundle except `VITE_API_URL`, which the bundle already has. Never give a server secret a `VITE_` prefix.

| Variable | Default | Meaning |
|---|---|---|
| `VITE_API_URL` | empty | The API's origin. Sets `connect-src` and the report URL. |
| `VITE_SENTRY_DSN` | empty | Error monitoring ([MONITORING.md](MONITORING.md)): its ingest origin is added to `connect-src`. |
| `CSP_REPORT_ONLY` | `true` | `false` enforces the strict policy (§1). |
| `CSP_REPORT_URI` | `<VITE_API_URL>/api/v1/security/csp-report` | Where the pages' reports go; `off` for none. |
| `CSP_STRICT_CHECK` | `false` | `true` makes the build fail when `vercel.json` is out of date. |

**Backend** (Render): `ENABLE_HSTS`, `HSTS_MAX_AGE`, `HSTS_INCLUDE_SUBDOMAINS`, `HSTS_PRELOAD` (§3);
`CSP_REPORT_URI` (where the API's own policy reports; default its own endpoint, `off` for none),
`CSP_REPORT_RATE_LIMIT`, `CSP_REPORT_MAX_DISTINCT`, `CSP_REPORT_RETENTION_DAYS` (§4). `CLIENT_URL` must list the
frontend's origin, as before: reports from pages not in it are ignored.

## 6. Deploying (Vercel + Render)

1. **Render (API)**: nothing new is required. Check `NODE_ENV=production`, `TRUST_PROXY=1` (the default in production)
   and `CLIENT_URL=https://<your-site>.vercel.app`. Deploy.
2. **Frontend**: write the headers with the live API's address and commit the result:
   ```bash
   cd frontend
   VITE_API_URL=https://<your-api>.onrender.com CSP_REPORT_ONLY=true npm run headers:write
   ```
   (PowerShell: `$env:VITE_API_URL='https://…'; $env:CSP_REPORT_ONLY='true'; npm run headers:write`.)
   Also set `VITE_API_URL` in the Vercel project, as before. Commit `vercel.json` and deploy.
3. Use the site for a few days (sign in with Google, browse, cart, checkout, chat, admin pages) and watch
   **Admin → Security headers**.
4. When the reports are only expected ones, write again with `CSP_REPORT_ONLY=false`, commit, deploy.
5. Check the live headers: `curl -sI https://<your-site>.vercel.app/ | grep -iE 'content-security|x-frame|strict-transport|permissions|referrer|x-content|cross-origin'`
   and `curl -sI https://<your-api>.onrender.com/api/health`. Then run
   [securityheaders.com](https://securityheaders.com), [Mozilla Observatory](https://developer.mozilla.org/en-US/observatory)
   and [CSP Evaluator](https://csp-evaluator.withgoogle.com/) against the **deployed** site; their grades only mean
   something there. Expect `img-src https:` to be flagged (documented above).

If the API moves behind the frontend's domain (a Vercel rewrite of `/api`), leave `VITE_API_URL` empty for the build
but set `CSP_REPORT_URI=/api/v1/security/csp-report` when writing the headers; `connect-src 'self'` then covers the API.

**Adding a third-party service** (payment gateway, analytics, maps, chat widget): add its exact origins to the one
directive it needs, in `security-headers.mjs`, write `vercel.json` again, and roll it out in Report-Only first:

| The service… | Add to |
|---|---|
| loads a script (payment SDK) | `script-src` |
| calls its API from the browser | `connect-src` |
| shows an iframe (card form, map) | `frame-src` |
| posts a form back (3-D Secure) | `form-action` |
| needs a browser feature | `Permissions-Policy`, for its origin only |

## 7. Testing

Automated (`npm test` in `backend`): `test/securityHeaders.test.ts` and `test/security.test.ts` check the API's
headers, HSTS only on HTTPS in production, the photo routes, the report endpoint (both formats, cleaning,
de-duplication, the cap, the rate limit, 400/413) and admin-only access, and that the frontend's strict policy has no
`'unsafe-inline'`, `'unsafe-eval'`, nonce or wildcard origin, and that `vercel.json` sends the expected headers.

Locally with the real frontend headers (the dev server sends everything **except** the CSP, because Vite's hot reload
injects an inline script):

```bash
cd frontend
npm run build
CSP_REPORT_ONLY=false npm run preview      # http://127.0.0.1:4173, strict policy enforced
```

Then, in the browser's DevTools:

| Check | How | Expected |
|---|---|---|
| Headers present | Network → the document → Response headers | the table in §2 (and `/google-signin.html` with its own policy) |
| No violations | Console, while using the shop (home, product, cart, checkout, sign-in incl. Google, chat, admin) | no "Refused to …" messages |
| Inline script blocked | Console: `const s = document.createElement('script'); s.textContent = 'alert(1)'; document.body.append(s)` | refused, `script-src` |
| Foreign script blocked | Console: `const s = document.createElement('script'); s.src = 'https://example.com/x.js'; document.body.append(s)` | refused |
| `eval` blocked | Console: `setTimeout('alert(1)')` | refused, `'unsafe-eval'` (DevTools' own console evaluation may bypass CSP; a string timer doesn't) |
| Clickjacking | Open a local page with `<iframe src="http://localhost:4173">` | the frame stays empty |
| nosniff | `curl -sI http://localhost:4173/ \| grep -i nosniff` | `X-Content-Type-Options: nosniff` |
| HSTS production-only | `curl -sI http://localhost:3000/api/health` | no `Strict-Transport-Security`; on the live API it is there |
| Reports | `CSP_REPORT_ONLY=true npm run preview`, run the inline-script check | nothing blocked, a report appears on Admin → Security headers |

## 8. Limitations

- The pages' headers only apply where `vercel.json` is used (Vercel) and on `vite preview`. Another host needs the same
  headers configured there (they are all in `security-headers.mjs`).
- `img-src https:` allows images from any HTTPS site (justified above). Restricting it would mean admins could only use
  uploaded photos or a fixed list of image hosts.
- Report-Only mode reports, it doesn't block: until `CSP_REPORT_ONLY=false`, the earlier, looser policy is what protects
  the pages.
- Reports come from visitors' browsers and can be forged within the limits above; they are for spotting problems, not
  evidence.
- A security-scanner grade is only meaningful for the deployed site; nothing here claims one.
