# Security layer: rate limits, security headers and request checks

These protect the API against brute force, floods, malformed or malicious requests and common browser attacks.
They are **one layer**: the application still depends on the checks in each endpoint (who may do what, ownership,
prices worked out on the server), on keeping dependencies updated, and on safe deployment settings. Installing these
middleware does not make the application "fully secure".

## Order of the middleware (`backend/src/app.js`)

```
request
  → trust proxy (TRUST_PROXY hops)          req.ip = the real visitor behind Render's proxy
  → helmet(helmetOptions())                 security headers on every response, errors and 429s included
  → cors(corsOptions)                       credentials only for CLIENT_URL (config/cors.ts)
  → /api generalApiLimiter                  before any body is read: a flood costs little
  → express.json({ limit: JSON_BODY_LIMIT }) 100 KB, strict JSON; bad JSON → 400, too big → 413
  → rejectUnsafeInput                       prototype keys, $-keys in the URL, deep nesting → 400
  → route: [authMiddleware] → [endpoint limiter] → validateRequest(zodSchema, then no $-keys left) → controller
  → notFound / errorHandler                 the same error shape, never stack traces or internals
```

Socket.IO (`/socket.io`) is attached to the HTTP server directly: it checks the access token on connect and has its own
message limits (docs/CHAT.md, docs/NOTIFICATIONS.md).

## 1. Rate limiting

`backend/src/middleware/rateLimitMiddleware.ts`, built on `express-rate-limit`.

- **Who is counted:** the IP (`req.ip`; IPv6 by /56 network), or the account for endpoints behind `authMiddleware`.
- **Proxies:** `TRUST_PROXY` = the number of proxies in front of the API (default 1 in production for Render, 0 in
  development). Only then is `X-Forwarded-For` read, and only that many hops: a visitor can't pick their own IP. Never
  set `trust proxy` to `true`.
- **Over the limit:** `429` with
  ```json
  { "success": false, "code": "RATE_LIMITED", "message": "Too many requests. Please try again later.", "retryAfter": 840 }
  ```
  and the headers `Retry-After`, `RateLimit-Policy: "600-in-15min"; q=600; w=900` and `RateLimit: "600-in-15min"; r=0; t=840`
  (IETF draft 8).
- **Every limit** is read from its environment variable on each request, so it can be tuned without code changes.

### The limits

| Endpoint(s) | Default | Per | Variable |
|---|---|---|---|
| Every `/api` request (not photos, `/api/health`, CORS preflights) | 600 / 15 min | IP | `RATE_LIMIT_MAX_REQUESTS`, `RATE_LIMIT_WINDOW_MS` |
| `POST /api/auth/login`, **failed** sign-ins only | 5 / 15 min | IP | `LOGIN_RATE_LIMIT` |
| `POST /api/auth/login`, wrong passwords for one email | 15 / 24 h | IP + email | `LOGIN_GUESS_DAILY_LIMIT` |
| `POST /api/auth/google`, failed only | 20 / 15 min | IP | `GOOGLE_LOGIN_RATE_LIMIT` |
| `POST /api/auth/register` | 10 / 15 min | IP | `REGISTER_RATE_LIMIT` |
| `POST /api/auth/verify-otp`, `/api/users/profile/email/verify` | 30 / 15 min | IP | `OTP_VERIFY_RATE_LIMIT` |
| `POST /api/auth/resend-otp`, `/api/users/profile/email/send-code` | 10 / 15 min | IP | `OTP_RESEND_RATE_LIMIT` |
| `POST /api/auth/forgot-password` | 10 / 15 min | IP | `FORGOT_PASSWORD_RATE_LIMIT` |
| `POST /api/auth/verify-reset-code` | 30 / 15 min | IP | `RESET_VERIFY_RATE_LIMIT` |
| `POST /api/auth/reset-password` | 10 / 15 min | IP | `RESET_PASSWORD_RATE_LIMIT` |
| `POST /api/auth/two-factor/verify`, `/enable/verify` | 30 / 15 min | IP | `TWO_FACTOR_VERIFY_RATE_LIMIT` |
| `PATCH /api/auth/two-factor/enable`, `/disable` | 10 / 15 min | account | `TWO_FACTOR_SETTINGS_RATE_LIMIT` |
| `PUT /api/users/change-password` | 5 / 15 min | account | `PASSWORD_CHANGE_RATE_LIMIT` |
| `POST /api/auth/refresh` | 60 / 15 min | IP | `REFRESH_RATE_LIMIT` |
| Sessions and devices | 100 / 15 min | account | `DEVICE_RATE_LIMIT` |
| Profile photo | 30 / 15 min | account | `PROFILE_PHOTO_RATE_LIMIT` |
| `POST /api/orders` (placing an order: the payment step) | 60 / 15 min | account | `ORDER_PLACE_RATE_LIMIT` |
| Cancelling orders | 60 / 15 min | account | `ORDER_CANCEL_RATE_LIMIT` |
| `POST /api/coupons/validate` | 120 / 15 min | IP | `COUPON_CHECK_RATE_LIMIT` |
| `POST /api/newsletter` | 10 / 15 min | IP | `NEWSLETTER_RATE_LIMIT` |
| `POST /api/consent` (cookie choices, docs/COOKIE_CONSENT.md) | 60 / 15 min | IP | `CONSENT_RATE_LIMIT` |
| Data downloads: requesting and fetching files (docs/ACCOUNT_DATA.md) | 30 / hour | account | `DATA_EXPORT_RATE_LIMIT` |
| `POST /api/account/closure/code`, `/closure/request` | 10 / 15 min | account | `ACCOUNT_CLOSURE_RATE_LIMIT` |
| `POST /api/account/closure/cancel` (not signed in) | 10 / 15 min | IP | `ACCOUNT_RESTORE_RATE_LIMIT` |
| `POST /api/admin/account-deletions/:id/retry` | 30 / 15 min | account | `DELETION_RETRY_RATE_LIMIT` |
| Products / categories (write) | 120 / 15 min | IP | `PRODUCT_WRITE_RATE_LIMIT`, `CATEGORY_WRITE_RATE_LIMIT` |
| Wishlist (write) | 300 / 15 min | IP | `WISHLIST_WRITE_RATE_LIMIT` |
| Reviews, shop settings, seller orders, notifications, chat, admin actions | see `.env.example` | account | `*_RATE_LIMIT` |

Why these numbers:

- **General limit 600, not 100.** One page of the shop makes 3–30 API calls (measured: home 7, product 4, account 12,
  admin dashboard 12, orders up to 31), and families, offices and mobile carriers put many people behind one IP. 100 per
  15 minutes would block a normal shopper after a handful of pages. The general limit is a ceiling against scripts; the
  strict limits sit on the endpoints that matter. Set `RATE_LIMIT_MAX_REQUESTS=100` if you want it anyway.
- **Sign-in counts failures only** (`skipSuccessfulRequests`), so people who sign in and out are never blocked, while 5
  wrong tries per network per 15 minutes stop guessing. It works with the account pause (docs/ACCOUNT_LOCKOUT.md), which
  protects one account whatever the network.

### Shared store for several servers

`RATE_LIMIT_STORE=memory` (default) keeps counts in the server's memory: right for one instance, which is how ShopSphere
runs (Render, one web service, Socket.IO in memory too). Counts restart with the server.

With more than one instance, set `RATE_LIMIT_STORE=mongo`: counts go to the `ratelimithits` collection
(`services/rateLimitStore.ts`), with one atomic update per counted request and a TTL index that deletes old counters.
No new service is needed. If the database fails, requests are let through and the error is logged (`passOnStoreError`),
so an outage doesn't lock every user out. (Redis via `rate-limit-redis` is a drop-in alternative at high traffic.)

## 2. Security headers (Helmet)

### API (`backend/src/config/security.ts`)

The API returns JSON and photos only, so its policy forbids everything a page could do:

| Header | Value | Protects against |
|---|---|---|
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` | a response opened as a page running scripts or being framed |
| `X-Content-Type-Options` | `nosniff` | browsers guessing a file is a script |
| `X-Frame-Options` | `DENY` | clickjacking (older browsers) |
| `Referrer-Policy` | `no-referrer` | URLs leaking to other sites |
| `Strict-Transport-Security` | `max-age=15552000; includeSubDomains` (production only) | downgrade to HTTP |
| `Cross-Origin-Resource-Policy` | `cross-origin` | kept open on purpose: the frontend on Vercel shows photos from `/api/uploads` |
| `Cross-Origin-Opener-Policy` | `same-origin` | cross-window attacks |
| `X-DNS-Prefetch-Control`, `X-Download-Options`, `X-Permitted-Cross-Domain-Policies`, `Origin-Agent-Cluster` | Helmet defaults | |
| `X-Powered-By` | removed | advertising Express |

HSTS: on when `NODE_ENV=production` (Render serves HTTPS), off in development so `http://localhost` keeps working.
`ENABLE_HSTS=false` turns it off (e.g. a production build tested over plain HTTP), `ENABLE_HSTS=true` forces it on.
Don't add `preload` unless every subdomain is HTTPS for good.

### Frontend (`frontend/vercel.json`)

The pages come from Vercel, so their headers are set there:

```
default-src 'self';
script-src  'self' https://accounts.google.com/gsi/client;
style-src   'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style;
font-src    'self' https://fonts.gstatic.com data:;
img-src     'self' data: blob: https:;
connect-src 'self' https://*.onrender.com wss://*.onrender.com https://accounts.google.com/gsi/;
frame-src   https://accounts.google.com/gsi/;
frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
```

plus `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Cross-Origin-Opener-Policy: same-origin-allow-popups` (Google's sign-in popup) and a `Permissions-Policy` that turns off
camera, microphone, location, payment and USB. Vercel adds HSTS itself. No inline script is allowed: the theme script
that runs before the first paint is now `frontend/public/theme-init.js`. `'unsafe-inline'` stays for styles only
(Google's button injects them); styles can't run code.

**Adding a third-party service** (payment gateway, analytics, maps, chat widget): add its origins to the directive it
needs, and nothing broader:

| The service… | Add to |
|---|---|
| loads a script (e.g. a payment SDK) | `script-src` |
| calls its API from the browser | `connect-src` |
| shows an iframe (card form, map, video) | `frame-src` |
| redirects back with a form post | `form-action` |
| shows images from its domain | already allowed (`img-src https:`) |

If the API gets its own domain instead of `*.onrender.com`, replace it in `connect-src` (`https://` and `wss://`).
Check the browser console after a change: a blocked resource says *"Refused to … because it violates the following
Content Security Policy directive"*. `CSP_REPORT_URI` makes the API's policy report such blocks.

## 3. Request checks

### NoSQL injection

1. **Every endpoint has a Zod schema** (`validateRequest`, docs/VALIDATION.md). Controllers never read `req.body`,
   `req.query` or `req.params`, only the checked values, and a test fails if a route has no schema. A field that must
   be text can't be an object, so `{"email": {"$ne": null}}` can't become a query condition. `strictObject` refuses unknown
   fields (`role`, `isAdmin`, `price`…).
2. **`rejectUnsafeInput`** (`middleware/sanitizeMiddleware.ts`), before every route and again after multer reads
   multipart form fields, refuses:
   - `__proto__`, `constructor` or `prototype` as a key anywhere (prototype pollution),
   - a key starting with `$` in the query string (`?$where=…`),
   - a NUL character in a key, and nesting deeper than 10 levels.
3. **After each schema** (`validateRequest`), any key starting with `$` still in the checked values is refused. No
   schema takes free-form objects today; this keeps it safe if one ever does.

   A `$` operator in a JSON body (`{"email": {"$ne": null}}`) is answered by the field's own rule first
   (*"Please enter a valid email address"*, `INVALID_PRODUCT_ID` for the wishlist, `404 "Invalid coupon code."` for
   coupons), so the API's existing answers stay the same. Refusals are `400 VALIDATION_ERROR` naming the field, never
   echoing the value. Nothing is silently deleted, so the client learns what was wrong. Control characters inside text
   are cleaned by each field's rule (turned into spaces, or removed).
4. Express 5 reads query strings with the simple parser: `?search[$ne]=x` is the plain key `search[$ne]`, never an
   object.
5. Search text is matched as text: regex characters are escaped before any `$regex`.
6. Ids in URLs must be 24 hexadecimal characters; anything else is 404.

(`express-mongo-sanitize` isn't used: it is unmaintained and doesn't work with Express 5's read-only `req.query`.)

### Input validation

Zod, as before: emails, Bangladeshi phone numbers, ids, quantities (whole numbers in range), prices (numbers ≥ 0),
lengths for every text, choices from fixed lists. Errors:

```json
{ "success": false, "code": "VALIDATION_ERROR", "message": "Please enter a valid email address",
  "errors": { "email": "Please enter a valid email address", "name": "Full name is required" } }
```

The error shape is ShopSphere's existing one (`fail()` in `utils/apiResponse.ts`, the shared `ApiError` type):
`errors` is an object of field → message, the HTTP status is in the status line. The frontend and the contract tests
rely on it, so it wasn't changed to another shape.

### XSS

- **Output:** the frontend renders user text with React, which escapes it; there is no `dangerouslySetInnerHTML`. Emails
  escape every value (`views/emails`).
- **Names, addresses, titles, short texts** (`lineOfText` / `requiredLine`): `< > { } $` are refused.
- **Free text that may contain `<` legitimately** (chat messages, notes to the seller, product descriptions and
  highlights, shipping notes, admin reasons): HTML tags are removed by `withoutTags` (`validators/commonValidator.ts`),
  together with the contents of `<script>`, `<style>`, `<iframe>`, `<svg>`… Ordinary text stays: `Price < 500`, `<3`.
  ShopSphere has no rich-text fields, so nothing is meant to keep HTML.

### Size limits

- JSON: 100 KB (`JSON_BODY_LIMIT`), `413 PAYLOAD_TOO_LARGE` above. Only JSON is read: a form posted from another site
  finds no body.
- Files: multer, separately: `MAX_IMAGE_SIZE_MB` (5), `MAX_PRODUCT_IMAGES` (5), JPG/PNG/WEBP only (type and extension),
  40 fields of at most 64 KB. The images are then checked by their content (`utils/imageInfo.ts`).
- Malformed JSON: `400 BAD_REQUEST "Request body is not valid JSON"`.
- Errors never contain stack traces, file paths, database messages or secrets: anything unexpected is logged on the
  server and answered with `500 "Something went wrong on our side…"`.

## 4. Testing with Postman

Base URL `http://localhost:3000/api` (or your `PORT`). For limits, lower them in `backend/.env` first and restart, e.g.
`RATE_LIMIT_MAX_REQUESTS=5`, `LOGIN_RATE_LIMIT=3`.

| Test | Request | Expect |
|---|---|---|
| Headers | `GET /api/products` → *Headers* tab | `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `RateLimit`, no `X-Powered-By`; no `Strict-Transport-Security` locally |
| General limit | `GET /api/products` 6× (Runner, 6 iterations) | 6th: `429`, `RATE_LIMITED`, `Retry-After` |
| Sign-in limit | `POST /api/auth/login` `{"email":"you@example.com","password":"Wrong123"}` 4× | 4th: `429 "Too many failed sign-in attempts…"`; a correct password doesn't count |
| Operator injection | `POST /api/auth/login` `{"email":{"$ne":null},"password":{"$ne":null}}` | `400 VALIDATION_ERROR`, `errors.email`; nobody is signed in |
| Query operator | `GET /api/products?$where=sleep(5000)` | `400` |
| Prototype key | raw body `{"email":"a@b.co","password":"x","__proto__":{"isAdmin":true}}` | `400` |
| Invalid email / types | `POST /api/auth/register` `{"name":123,"email":"nope","password":"1","confirmPassword":"1","accountType":"customer"}` | `400`, `errors.name`, `errors.email`, `errors.password` |
| Unknown field | add `"role":"admin"` to the register body | `400`, `errors.role` |
| Markup in a name | `"name":"<img src=x onerror=alert(1)>"` | `400 "Full name contains invalid characters"` |
| Tags in free text | send a chat message `"<b>Hi</b><script>x()</script> price < 500"` | saved as `Hi price < 500` |
| Malformed JSON | raw `{"email": "a@b.co",` (Content-Type `application/json`) | `400 "Request body is not valid JSON"` |
| Too large | JSON with a 200 KB string | `413 PAYLOAD_TOO_LARGE` |
| Different clients | with `TRUST_PROXY=1`, send `X-Forwarded-For: 1.1.1.1` vs `2.2.2.2` | separate counts; with `TRUST_PROXY=0` the header is ignored |

Automated: `backend/test/security.test.ts` (part of `npm test`).

## 5. Production checklist

- `NODE_ENV=production` (HSTS on, secure cookies, `TRUST_PROXY` defaults to 1).
- `TRUST_PROXY` = the real number of proxies (Render: 1; Cloudflare in front of Render: 2).
- `CLIENT_URL` = the exact frontend origin(s): credentialed CORS is allowed for these only.
- One instance: `RATE_LIMIT_STORE=memory` is fine. Several: `RATE_LIMIT_STORE=mongo`.
- Strong `JWT_ACCESS_SECRET` (Render generates it), MongoDB user with access to its own database only, Atlas IP list.
- Update `connect-src` in `frontend/vercel.json` if the API isn't on `*.onrender.com`.
- Run `npm audit` regularly and update dependencies.
- Decide on `AUDIT_LOG_RETENTION_DAYS` (docs/AUDIT_LOG.md): unset keeps audit records forever.
- Check **Admin → Audit logs → Security events** regularly: failed sign-ins, paused sign-ins, forged tokens,
  refused admin pages and unusual sign-in locations are recorded there.

## 6. Limitations

- In-memory counts are per server and reset on restart (see the shared store above).
- Limits by IP can't tell people apart behind the same IP (offices, mobile carriers): that is why the general limit
  is generous. Distributed attacks from many IPs need protection in front of the app (Cloudflare, Render's DDoS
  protection); application rate limits don't stop them.
- Tag removal is not an HTML sanitiser. It is right for plain-text fields, which is all ShopSphere has. A rich-text
  field would need an allow-list sanitiser such as DOMPurify / sanitize-html instead.
- `style-src 'unsafe-inline'` on the frontend is needed by Google's button.
- The frontend headers only apply on Vercel (`vercel.json`); the Vite dev server doesn't send them.
- Chat's per-minute message limit (services/chat.ts) is in memory, per server.
