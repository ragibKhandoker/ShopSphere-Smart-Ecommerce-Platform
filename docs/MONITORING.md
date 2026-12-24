# Error monitoring (Sentry)

ShopSphere reports crashes and unexpected failures to [Sentry](https://sentry.io) from the browser and from the API,
so problems are seen and fixed before customers write in. Monitoring is **optional**: without a DSN nothing is
sent, nothing is loaded from Sentry, and the shop works exactly as before.

- **Frontend:** React error boundaries (the whole app, each page, and extra parts of a page), unexpected API failures,
  uncaught errors, a trail of the shopper's last steps, and page-load and navigation timings.
- **Backend:** every 500 (with the request's method, route and API version), failures of background work (email
  worker, schedulers, MongoDB), uncaught exceptions and rejections, and request timings.
- **Privacy:** an account is identified by its **id and role only**. No email, name, phone, address, password, token,
  cookie, request body or anything typed into a form is ever sent (see [What is never sent](#what-is-never-sent)).
- **References:** when something breaks, the customer sees a reference, which is the Sentry event id. It is shown
  **only when a report was really made**, so support can always find it.

## Contents

1. [Setup](#setup)
2. [Environment variables](#environment-variables)
3. [What is reported](#what-is-reported)
4. [What is never sent](#what-is-never-sent)
5. [Error screens and references](#error-screens-and-references)
6. [Breadcrumbs (the shopper's trail)](#breadcrumbs-the-shoppers-trail)
7. [Performance tracing](#performance-tracing)
8. [Releases, environments and source maps](#releases-environments-and-source-maps)
9. [Sentry dashboard setup](#sentry-dashboard-setup)
10. [Alerts](#alerts)
11. [Finding a customer's reference](#finding-a-customers-reference)
12. [How to check it works](#how-to-check-it-works)
13. [Files](#files)

## Setup

1. **Create two projects in Sentry.** Use *Projects > Create project*:
   - one **React** project, e.g. `shopsphere-web`;
   - one **Node.js / Express** project, e.g. `shopsphere-api`.

   With two projects, browser and server issues, alerts and quotas stay apart.
2. **Copy each DSN.** It is under *Project settings > Client keys (DSN)*.
3. **Backend (Render).** Set `SENTRY_DSN` in the dashboard. `render.yaml` already lists it, with `sync: false`.
   The start script loads `src/instrument.ts` before the server (`node --import ./src/instrument.ts server.js`), so
   nothing else needs changing.
4. **Frontend (Vercel).** Set `VITE_SENTRY_DSN` in *Project > Settings > Environment Variables*. Then run
   `npm run headers:write` with the same value, which adds Sentry's ingest origin to the Content-Security-Policy, and
   commit `vercel.json`:

   ```bash
   cd frontend
   VITE_API_URL=https://<your-api> VITE_SENTRY_DSN=https://<key>@o123.ingest.sentry.io/456 npm run headers:write
   ```

   If you skip this step, the browser blocks the reports, and `npm run build` (`headers:check`) warns that
   `vercel.json` is out of date.
5. **Source maps (optional, recommended).** These make stack traces readable. In Vercel, set `SENTRY_AUTH_TOKEN`,
   `SENTRY_ORG` and `SENTRY_PROJECT` as build-time variables (see
   [Releases, environments and source maps](#releases-environments-and-source-maps)).
6. **Server-side scrubbing in Sentry.** Make these settings in each project, under *Settings > Security & Privacy*.
   They are a second safety net:
   - turn **Data Scrubber** on, and **Use Default Scrubbers** on;
   - turn **Prevent Storing of IP Addresses** on;
   - add these Additional Sensitive Fields: `email`, `phone`, `address`, `password`, `token`, `otp`.
7. Set up the [dashboard](#sentry-dashboard-setup) and the [alerts](#alerts).

Local development needs nothing: leave the DSNs empty. To try it locally, put a DSN in `backend/.env` and
`frontend/.env`. `SENTRY_ENVIRONMENT=development` keeps those reports apart from production ones.

> **Never commit a real DSN or token.** `.env` files are git-ignored. `SENTRY_AUTH_TOKEN` must stay in CI secrets
> only and never get a `VITE_` prefix: Vite puts every `VITE_` variable into the public bundle.

## Environment variables

### Backend (`backend/.env`)

| Variable | Default | What it does |
| --- | --- | --- |
| `SENTRY_DSN` | *(empty: off)* | The backend project's DSN. |
| `SENTRY_ENVIRONMENT` | `APP_ENV`, else `NODE_ENV` | The environment shown in Sentry (`production`, `staging`...). |
| `SENTRY_RELEASE` | `shopsphere-api@<version>` | The release name. The version is `APP_VERSION`, else Render's commit (`RENDER_GIT_COMMIT`, 12 characters), else `package.json`. |
| `SENTRY_TRACES_SAMPLE_RATE` | `0.1` in production, `1` elsewhere | The share of requests traced for performance, from 0 to 1. |
| `SENTRY_DEBUG` | `false` | `true` makes the SDK log what it does. Use it only while setting up. |

### Frontend (`frontend/.env`, Vercel)

| Variable | Default | What it does |
| --- | --- | --- |
| `VITE_SENTRY_DSN` | *(empty: off)* | The frontend project's DSN. It is public by design: it can only send reports. It is also used by `headers:write` for the CSP. |
| `VITE_APP_ENV` | Vite's mode (`production` for builds) | The environment shown in Sentry. |
| `VITE_SENTRY_TRACES_SAMPLE_RATE` | `0.1` in production, `1` elsewhere | The share of page loads and navigations traced. |
| `SENTRY_RELEASE` / `VITE_APP_VERSION` | `shopsphere-web@<commit or version>` | The release name, baked into the bundle at build time. The version is `VITE_APP_VERSION`, else Vercel's or GitHub's commit (12 characters), else `package.json`. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | *(unset: no upload)* | Source map upload, from **CI builds only**. These are build-time secrets with no `VITE_` prefix. |

## What is reported

### Frontend

| What | Reported as | Where |
| --- | --- | --- |
| The whole app crashes (a provider, the header, the router) | `error`, `area: app` | `AppErrorBoundary` in `main.jsx` |
| A page crashes while drawing | `error`, `area: route`, `route` tag (ids replaced by `:id`) | `RouteErrorBoundary` in `Layout.jsx`, and in `AccountLayout.tsx` for the account area |
| A page's code is still missing after one reload (a broken deploy or CDN) | `warning`, `kind: chunk-load` | `RouteErrorBoundary` |
| An extra part crashes: cart drawer, footer, toasts, welcome dialog, site tour, app banners, product Q&A, recommendations | `error`, its own `area` | `ErrorBoundary` around each one. The rest of the page keeps working. |
| API **5xx** answers | `error`, `area: api`, tags `kind: server`, `method`, `route`, `status`, `code`, `backend_reference` | `api/client.ts`, `api/upload.ts` through `monitoring/apiErrors.ts` |
| An answer that isn't the API's JSON (a host's error page, a wrong `VITE_API_URL`) | `error`, `kind: unexpected-response` | the same |
| A path the API doesn't have (the app calling something that doesn't exist) | `error`, `kind: missing-route` | the same |
| `UNSUPPORTED_API_VERSION` | `error`, `kind: unsupported-version` | the same |
| `400 BAD_REQUEST` (the API couldn't read the request) | `warning`, `kind: bad-request` | the same |
| Uncaught errors and unhandled promise rejections | `error` | the Sentry SDK |

API issues are grouped by endpoint and failure (`api / kind / method / route / status`), not by message. So
`POST /orders` failing 50 times is one issue with 50 events.

**Not reported (expected).** These are only kept as breadcrumbs, as context for the next report:
- being offline or the server being unreachable (status 0);
- `401` (signed out, token expired), `403`, `404` for a missing product, `409`, `413`, `422` and validation errors;
- `429` rate limits;
- services the site has switched off or that are down outside the shop: `EMAIL_UNAVAILABLE`, `EMAIL_SEND_FAILED`,
  `GOOGLE_UNAVAILABLE`, `PUSH_NOT_CONFIGURED`;
- cancelled requests (`AbortError`), browser-extension errors, and `ResizeObserver` warnings.

### Backend

| What | How |
| --- | --- |
| Every **500** | `errorMiddleware.errorHandler` calls `reportServerError`, with tags `http.method`, `route`, `api_version` and `request_id`, and the account's id and role. |
| Failures of background work | Every `console.error(...)` becomes an event (`captureConsoleIntegration`), grouped by its `[area]` prefix (`[email]`, `[campaigns]`, MongoDB errors...). The `[error] METHOD path` line that `errorHandler` logs is dropped, because the 500 is already reported with its request. |
| Uncaught exceptions and unhandled rejections | The Sentry SDK (default integrations). |
| 4xx answers | **Never reported.** They are answers, not bugs. |

Every response has an **`X-Request-Id`** header. It is the caller's own ID if it looks safe, otherwise a new UUID.
It is also on the report as the `request_id` tag, and CORS exposes it to the frontend.

## What is never sent

Both sides scrub every event, breadcrumb and span before it leaves:
- frontend: `frontend/src/monitoring/scrub.ts`;
- backend: `backend/src/config/monitoring.ts`.

The SDKs are also configured not to collect personal data (`dataCollection`: no user info, cookies, bodies,
database query values or local variables).

| Data | How it is handled |
| --- | --- |
| User | Only `{ id, role }`. Email, name, username and IP are removed. |
| Emails in any text | Replaced with `[email]`. |
| JWTs and `Bearer ...` | Replaced with `[jwt]` and `Bearer [Filtered]`. |
| Query values such as `token`, `code`, `otp`, `password`, `secret`, `signature`, `email`, `q`/`search` | Replaced with `[Filtered]`. |
| 11 or more digits (card and phone numbers) | Replaced with `[number]`. Dates and times stay readable. |
| Keys named like `password`, `token`, `secret`, `auth`, `cookie`, `session`, `otp`, `card`, `cvv`, `phone`, `email`, `address` | Their value is replaced with `[Filtered]`, at any depth. |
| Request bodies and cookies | Never sent. |
| Headers | Backend: only `user-agent`, `content-type`, `content-length`, `accept`, `origin`, `referer`, `x-request-id` and `api-version`. Frontend: only `User-Agent` and `Referer`. |
| Console breadcrumbs (frontend) | Only `console.error`. Text-input breadcrumbs are dropped. |

Breadcrumbs added by the shop hold **ids, counts and flags only**, never product names, addresses or notes.

The cookie and storage list in the privacy panel names Sentry as a third-party service that sets no cookies
(`frontend/src/data/cookieCatalog.ts`).

## Error screens and references

| Boundary | Where | What the customer sees |
| --- | --- | --- |
| `AppErrorBoundary` | around everything (`main.jsx`) | A full-window card: "Something went wrong", the reference with a **Copy** button, **Try again** and **Go to the homepage**. |
| `RouteErrorBoundary` | around the pages (`Layout.jsx`) and the account area's sections (`AccountLayout.tsx`) | The same card inside the page. The header and footer stay, and so does the account menu. It clears itself on navigation. Offline or a missing chunk shows the offline screen or one reload ([docs/PWA.md](PWA.md)). |
| `ErrorBoundary` (component level) | cart drawer, footer, toasts, welcome dialog, site tour, app banners (hidden on error); product recommendations (hidden); product Q&A (a compact "This part couldn't be shown" card with **Try again**) | The rest of the page keeps working. |

The reference is the Sentry **event id**, 32 hexadecimal characters:
- **Crashes:** the browser's event id.
- **API failures:** the API's own event id (`reference` in the 500 body, see `ApiErrorDetails.reference` in
  `@shopsphere/shared`), because that event holds the server-side stack trace. When the API made no report, the
  browser's event id is used. The browser event also carries the API's id as the `backend_reference` tag, which
  links the two.
- **In messages:** for API failures it is added to the error message ("... Reference: 3f2a...") that the page
  already shows. Every form and toast that shows `readApiError(err).message` gets it for free.
- **Trying again:** after two tries that didn't help, **Try again** becomes **Reload the page**.
- **When there is no report** (monitoring off, or an expected failure), no reference is shown and none is put in the
  API's body. A reference that leads nowhere would only cost the customer and support time. In development a `local-…` reference is shown: it is in the console.

To use a section boundary somewhere new:

```tsx
import ErrorBoundary from '../components/monitoring/ErrorBoundary.tsx';

<ErrorBoundary area="order timeline" resetKey={order.id}>
  <OrderTimeline order={order} />
</ErrorBoundary>
```

Pass `fallback={null}` to hide an optional part on error, or a function `({ reference, reset }) => ...` to draw
your own fallback.

## Breadcrumbs (the shopper's trail)

Besides Sentry's own trail (navigations, clicks, `console.error`, fetches), the shop adds these steps with
`trackStep()` from `frontend/src/monitoring/sentry.ts`:

| Step | Data | Where |
| --- | --- | --- |
| `shop.product` "Viewed a product" | `productId` | `ProductPage.jsx` |
| `shop.cart` "Added to cart" | `productId`, `qty` | `ShopContext.tsx` |
| `shop.cart` "Added several items to cart" | `count` | `ShopContext.tsx` |
| `shop.wishlist` "Saved to / Removed from wishlist" | `productId` | `WishlistContext.tsx` |
| `shop.checkout` "Started checkout" | none | `CheckoutPage.tsx` |
| `shop.checkout` "Placing the order" | `lines`, `coupon` (true or false) | `CheckoutPage.tsx` |
| `shop.order` "Order placed" | `orderId` | `CheckoutPage.tsx` |
| `api` failed calls that weren't reported | `method`, `url` (route with `:id`), `status_code`, `code` | `monitoring/apiErrors.ts` |

The account (`{ id, role }`) is set on sign-in and session restore, and cleared on sign-out (`AuthContext.jsx`). On
the API it is set per request by `authMiddleware` and `optionalAuth`. The SDK keeps one scope per request, so it
never leaks between visitors.

## Performance tracing

- **Frontend:** page loads and navigations, named by route (`/product/:id`, not the URL that was opened)
  (`reactRouterBrowserTracingIntegration` and `monitoredRoutes(Routes)` in `App.jsx`). Traces continue into the API
  only: `tracePropagationTargets` is the API origin, so `sentry-trace` and `baggage` headers are never sent to other
  sites. CORS already allows them, since the API reflects the requested headers.
- **Backend:** Express routes, outgoing HTTP calls and MongoDB operations, through the auto-instrumentation that
  `--import ./src/instrument.ts` enables. Health checks and saved pictures are ignored (`ignoreSpans`).
- **Sample rates:** `0.1` in production (1 in 10 requests or page loads) and `1` elsewhere. Lower the rate if the
  quota runs short; raise it for a short investigation.

## Releases, environments and source maps

- **Release names:**
  - frontend: `shopsphere-web@<commit>`;
  - backend: `shopsphere-api@<commit>`.

  On Vercel and Render the commit is picked up automatically, so every deploy is its own release. *Releases* in
  Sentry then shows which deploy introduced or fixed an issue.
- **Environments:** set `SENTRY_ENVIRONMENT` / `VITE_APP_ENV` per deploy (e.g. `production` and `preview`). Filter by
  environment in issues, dashboards and alerts.
- **Source maps:** uploaded **from CI builds only**. The build uploads them when `CI` is set (Vercel and GitHub
  Actions set it) **and** `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are all set. When it does:
  - maps are built **hidden**, with no `sourceMappingURL` comment;
  - they are uploaded under the same release name, with debug IDs;
  - they are **deleted from `dist`** before deploy, so the live site never serves source code.

  Any other build, including every local build, makes no maps at all.
- **Creating the token:** in Sentry, go to *Settings > Developer Settings > Organization Tokens > Create New Token*.
  That token type has exactly the scopes needed for releases and source maps. Store it in Vercel as
  `SENTRY_AUTH_TOKEN` for the *Production* and *Preview* environments. It is not needed at runtime.

## Sentry dashboard setup

Create one dashboard for both projects under *Dashboards > Create Dashboard*, named "ShopSphere health". Add these
widgets:

| Widget | Type | Query / settings |
| --- | --- | --- |
| Errors by project | Line chart (Errors) | `count()` grouped by `project`; environment `production` |
| Crash-free sessions (web) | Big number (Releases) | `crash_free_rate(session)`; project `shopsphere-web` |
| Top issues | Table (Issues) | `is:unresolved`, sorted by events, last 24h |
| API 5xx by route | Table (Errors) | `area:api kind:server`, grouped by `route`, `count()` |
| Server errors by API route | Table (Errors) | project `shopsphere-api`, grouped by `route`, `count()` |
| Background failures | Table (Errors) | project `shopsphere-api` `logger:console`, grouped by issue |
| Crashing UI areas | Bar chart (Errors) | project `shopsphere-web` `!area:api`, grouped by `area` |
| Page load p75 | Line chart (Spans) | `p75(span.duration)` where `span.op:pageload`, grouped by `transaction` |
| API latency p95 | Table (Spans) | project `shopsphere-api` `span.op:http.server`, `p95(span.duration)` grouped by `transaction` |
| Errors by release | Bar chart (Errors) | `count()` grouped by `release`, last 7 days |

Useful saved searches in *Issues*:
- `is:unresolved area:api kind:server`: the API failing for customers;
- `is:unresolved area:route`: pages crashing;
- `is:unresolved logger:console`: background jobs failing;
- `is:unresolved release:latest`: what the last deploy broke.

## Alerts

Create these under *Alerts > Create Alert*. Send them to the team's email or chat: Sentry's Slack and Discord
integrations are under *Settings > Integrations*.

1. **New issue in production** (Issue alert, both projects):
   - When: *A new issue is created*.
   - If: *The event's environment is production*, and *The event's level is equal to or greater than error*.
   - Then: notify the team. Action interval: 5 minutes.
2. **Issue spiking** (Issue alert, both projects):
   - When: *The issue is seen more than 50 times in 1 hour*.
   - Then: notify the team, and also on-call if you have it. Action interval: 30 minutes.
3. **Checkout broken** (Issue alert, `shopsphere-web`):
   - When: *An event is seen*.
   - If: *The event's tags match* `area` equals `api` **and** `route` equals `/orders` (placing an order).
   - Then: notify immediately. Action interval: 5 minutes.
4. **API error rate** (Metric alert, `shopsphere-api`):
   - Metric: *Number of errors* (`event.type:error`), environment `production`, over 5 minutes.
   - Critical above 20, warning above 5 (adjust to your traffic).
5. **Slow API** (Metric alert, `shopsphere-api`):
   - Metric: `p95(span.duration)` for `span.op:http.server`, over 10 minutes.
   - Critical above 2000 ms, warning above 1000 ms.
6. **Background job failures** (Issue alert, `shopsphere-api`):
   - If: the tag `logger` equals `console`, and it is seen more than 10 times in 1 hour.
   - Catches email delivery, schedulers and the database.
7. **Regression** (Issue alert, both projects):
   - When: *The issue changes state from resolved to unresolved*.

Turn on *Settings > Projects > (project) > Ownership Rules* if the team splits work. For example, `tags.area:api`
can go to the backend people.

## Finding a customer's reference

A customer can copy the reference from the error screen, or from the error message ("Reference: 3f2a9c..."). To
find the report:
- paste it into the issue search in Sentry: an event id jumps straight to the event; or
- open `https://<org>.sentry.io/issues/?query=<reference>`.

For an API failure, the event shows the server's stack trace, route and request id. The browser's event, found with
`backend_reference:<reference>`, shows the page, the trail of steps and the browser.

If a customer quotes a request id from the `X-Request-Id` header (e.g. support asked them to copy it from the
browser's network panel), search for `request_id:<id>`.

## How to check it works

These are manual checks. No automated run has been done yet.

1. **Off by default.** Leave the DSNs empty, start both apps, and click around. The browser's network panel shows no
   requests to `sentry.io`. The server log shows no "Error monitoring on" line.
2. **Backend on.** Put `SENTRY_DSN` in `backend/.env` and restart (`npm run dev`). The log shows
   `📡 Error monitoring on (Sentry, development, shopsphere-api@..., traces 1)`. Make a route throw, e.g. with a
   temporary `throw new Error('test')` in a controller. Call it: the 500 body has a `reference`, and that id opens the
   event in Sentry. Check the event: the user is only `{ id, role }`, there are no cookies or body, and the tags
   `route`, `api_version` and `request_id` are set.
3. **Frontend on.** Put `VITE_SENTRY_DSN` in `frontend/.env` and restart `npm run dev`.
   - In a page component, temporarily throw while rendering. Open the page: the error card shows a reference, and
     **Try again** and **Go to the homepage** work. The event in Sentry has `area: route`, the component stack and
     breadcrumbs.
   - Stop the API, or make an endpoint answer 500. The failing action's message ends with "Reference: ...".
   - Wrong passwords, sign-outs and going offline create **no** events.
4. **CSP.** Build and preview with the DSN set (`npm run build && npm run preview`): reports are sent, and the console
   shows no CSP violation for `ingest.sentry.io`.
5. **Source maps.** In a Vercel preview deploy with the three `SENTRY_*` variables set, the build log shows the
   upload, `dist` has no `.map` files, and a frontend error in Sentry shows the original TypeScript lines.

Automated tests:
- `backend/test/monitoring.test.ts` covers the settings, the scrubbing, console grouping, the 500 reference (only
  when reported), no reports for 4xx, and `X-Request-Id`. Run it with `npm test` in `backend`.

## Files

**Backend**
- `src/instrument.ts`: `Sentry.init`, loaded with `--import` by `npm start` and `npm run dev`.
- `src/config/monitoring.ts`: settings, scrubbing, console grouping and `beforeSend` (plain functions, testable).
- `src/services/monitoring.ts`: `reportServerError`, `setMonitoredUser`, `tagRequest`, `reportProblem`,
  `flushMonitoring`. These are no-ops while monitoring is off.
- `src/middleware/requestIdMiddleware.ts`: `X-Request-Id`.
- Changed:
  - `src/middleware/errorMiddleware.ts`: reports 500s and adds the `reference`;
  - `src/middleware/authMiddleware.ts`: sets the user (id and role);
  - `src/app.js`: request ids;
  - `src/config/cors.ts`: exposes `X-Request-Id`;
  - `server.js`: flushes reports on shutdown;
  - `package.json`: scripts and `@sentry/node`;
  - `.env.example`, `../render.yaml`.
- `test/monitoring.test.ts`.

**Shared**
- `src/error.ts`: `ApiErrorDetails.reference`.

**Frontend**
- `src/monitoring/sentry.ts`: `initMonitoring`, `reportError`, `setMonitoredUser`, `trackStep`, `trackApiFailure`,
  `monitoredRoutes`.
- `src/monitoring/errorLogger.ts`: `logError`, used by every boundary; `setErrorReporter` for another service.
- `src/monitoring/scrub.ts`: scrubbing.
- `src/monitoring/apiErrors.ts`: which API failures are reported, the grouping, and the reference.
- `src/components/monitoring/ErrorBoundary.tsx`, `AppErrorBoundary.tsx`, `ErrorFallback.tsx`.
- `src/styles/monitoring.css`.
- Changed:
  - `src/main.jsx`, `src/App.jsx`, `src/components/layout/Layout.jsx`;
  - `src/components/pwa/RouteErrorBoundary.tsx`;
  - `src/api/client.ts`, `src/api/upload.ts`;
  - `src/context/AuthContext.jsx`, `ShopContext.tsx`, `WishlistContext.tsx`;
  - `src/pages/ProductPage.jsx`, `CheckoutPage.tsx`;
  - `src/data/cookieCatalog.ts`, `src/styles/index.css`;
  - `security-headers.mjs`: the Sentry origin in `connect-src`;
  - `vite.config.js`: release and CI-only source maps;
  - `package.json`: `@sentry/react`, `@sentry/vite-plugin`;
  - `.env.example`.
