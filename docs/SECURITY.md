# Security layer: rate limits, security headers and request checks

These protect the API against brute force, floods, malformed or malicious requests and common browser attacks.
They are **one layer**: the application still depends on the checks in each endpoint (who may do what, ownership,
prices worked out on the server), on keeping dependencies updated, and on safe deployment settings. Installing these
middleware does not make the application "fully secure".

## Order of the middleware (`backend/src/app.js`)

```
request
  → trust proxy (TRUST_PROXY hops)          req.ip = the real visitor behind Render's proxy
  → securityHeaders()                      Helmet, Permissions-Policy, HSTS (HTTPS only): every response, errors and 429s included
  → cors(corsOptions)                       credentials only for CLIENT_URL (config/cors.ts)
  → /api generalApiLimiter                  before any body is read: a flood costs little (every version, and the old paths)
  → express.json({ limit: JSON_BODY_LIMIT }) 100 KB, strict JSON; bad JSON → 400, too big → 413
  → rejectUnsafeInput                       prototype keys, $-keys in the URL, deep nesting → 400
  → /api routes/index.ts                    the API version: /api/v1 (API-Version header), unsupported version → 404,
                                            old /api/... paths → the same v1 routers (docs/API_VERSIONING.md)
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
| `POST /api/v1/auth/login`, **failed** sign-ins only | 5 / 15 min | IP | `LOGIN_RATE_LIMIT` |
| `POST /api/v1/auth/login`, wrong passwords for one email | 15 / 24 h | IP + email | `LOGIN_GUESS_DAILY_LIMIT` |
| `POST /api/v1/auth/google`, failed only | 20 / 15 min | IP | `GOOGLE_LOGIN_RATE_LIMIT` |
| `POST /api/v1/auth/register` | 10 / 15 min | IP | `REGISTER_RATE_LIMIT` |
| `POST /api/v1/auth/verify-otp`, `/api/v1/users/profile/email/verify` | 30 / 15 min | IP | `OTP_VERIFY_RATE_LIMIT` |
| `POST /api/v1/auth/resend-otp`, `/api/v1/users/profile/email/send-code` | 10 / 15 min | IP | `OTP_RESEND_RATE_LIMIT` |
| `POST /api/v1/auth/forgot-password` | 10 / 15 min | IP | `FORGOT_PASSWORD_RATE_LIMIT` |
| `POST /api/v1/auth/verify-reset-code` | 30 / 15 min | IP | `RESET_VERIFY_RATE_LIMIT` |
| `POST /api/v1/auth/reset-password` | 10 / 15 min | IP | `RESET_PASSWORD_RATE_LIMIT` |
| `POST /api/v1/auth/two-factor/verify`, `/enable/verify` | 30 / 15 min | IP | `TWO_FACTOR_VERIFY_RATE_LIMIT` |
| `PATCH /api/v1/auth/two-factor/enable`, `/disable` | 10 / 15 min | account | `TWO_FACTOR_SETTINGS_RATE_LIMIT` |
| `PUT /api/v1/users/change-password` | 5 / 15 min | account | `PASSWORD_CHANGE_RATE_LIMIT` |
| `POST /api/v1/auth/refresh` | 60 / 15 min | IP | `REFRESH_RATE_LIMIT` |
| Sessions and devices | 100 / 15 min | account | `DEVICE_RATE_LIMIT` |
| Profile photo | 30 / 15 min | account | `PROFILE_PHOTO_RATE_LIMIT` |
| `POST /api/v1/orders` (placing an order: the payment step) | 60 / 15 min | account | `ORDER_PLACE_RATE_LIMIT` |
| Cancelling orders | 60 / 15 min | account | `ORDER_CANCEL_RATE_LIMIT` |
| `POST /api/v1/coupons/validate` | 120 / 15 min | IP | `COUPON_CHECK_RATE_LIMIT` |
| `POST /api/v1/newsletter` | 10 / 15 min | IP | `NEWSLETTER_RATE_LIMIT` |
| `POST /api/v1/consent` (cookie choices, docs/COOKIE_CONSENT.md) | 60 / 15 min | IP | `CONSENT_RATE_LIMIT` |
| Data downloads: requesting and fetching files (docs/ACCOUNT_DATA.md) | 30 / hour | account | `DATA_EXPORT_RATE_LIMIT` |
| `POST /api/v1/account/closure/code`, `/closure/request` | 10 / 15 min | account | `ACCOUNT_CLOSURE_RATE_LIMIT` |
| `POST /api/v1/account/closure/cancel` (not signed in) | 10 / 15 min | IP | `ACCOUNT_RESTORE_RATE_LIMIT` |
| `POST /api/v1/admin/account-deletions/:id/retry` | 30 / 15 min | account | `DELETION_RETRY_RATE_LIMIT` |
| Products / categories / brands (write) | 120 / 15 min | IP | `PRODUCT_WRITE_RATE_LIMIT`, `CATEGORY_WRITE_RATE_LIMIT`, `BRAND_WRITE_RATE_LIMIT` |
| Wishlist (write) | 300 / 15 min | IP | `WISHLIST_WRITE_RATE_LIMIT` |
| `POST /api/v1/stock-notifications/subscribe` (docs/STOCK_NOTIFICATIONS.md) | 30 / 15 min | account; IP for guests | `STOCK_NOTIFICATION_RATE_LIMIT` |
| `PATCH /api/v1/seller/products/:id/low-stock-threshold` (docs/INVENTORY_ALERTS.md) | 100 / 15 min | account | `STOCK_THRESHOLD_RATE_LIMIT` |
| `PUT /api/v1/cart` (docs/CUSTOMER_ALERTS.md) | 600 / 15 min | account | `CART_WRITE_RATE_LIMIT` |
| `PATCH /api/v1/notifications/preferences` (docs/NOTIFICATION_PREFERENCES.md) | 120 / 15 min | account | `NOTIFICATION_PREFERENCES_RATE_LIMIT` |
| `POST /api/v1/referrals/invite` (docs/REFERRALS.md; the daily limit comes on top) | 30 / hour | account | `REFERRAL_INVITE_RATE_LIMIT` |
| `GET /api/v1/referrals/validate/:code` | 60 / 15 min | IP | `REFERRAL_CHECK_RATE_LIMIT` |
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

## 2. Security headers & Content-Security-Policy

Full details, the policy directive by directive, the Report-Only roll-out and deployment: **docs/SECURITY_HEADERS.md**.
In short:

- **API** (`backend/src/config/security.ts`, `middleware/securityHeaders.ts`): `default-src 'none'` policy (always
  enforced), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`,
  `Cross-Origin-Resource-Policy: same-origin` (the photo routes say `cross-origin` themselves), COOP `same-origin`, and
  HSTS `max-age=31536000; includeSubDomains` in production on HTTPS requests only.
- **Frontend** (`frontend/security-headers.mjs` → `frontend/vercel.json`): a strict policy with no `'unsafe-inline'`,
  `'unsafe-eval'`, nonce or wildcard origin (the API's exact origin in `connect-src`), rolled out with
  `CSP_REPORT_ONLY=true` first, plus `nosniff`, `DENY`, `strict-origin-when-cross-origin`, `Permissions-Policy`,
  COOP `same-origin-allow-popups` (Google sign-in) and CORP `same-origin`.
- **Google sign-in** runs on its own frame page (`public/google-signin.html`), the only page whose policy allows
  inline styles (Google's button needs them); the shop's pages never load Google's script.
- **Violation reports**: `POST /api/v1/security/csp-report` (validated, 16 KB, rate limited, cleaned, de-duplicated,
  capped); admins read them on **Admin → Security headers**.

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

Base URL `http://localhost:3000/api/v1` (or your `PORT`; docs/API_VERSIONING.md). For limits, lower them in `backend/.env` first and restart, e.g.
`RATE_LIMIT_MAX_REQUESTS=5`, `LOGIN_RATE_LIMIT=3`.

| Test | Request | Expect |
|---|---|---|
| Headers | `GET /api/v1/products` → *Headers* tab | `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `RateLimit`, no `X-Powered-By`; no `Strict-Transport-Security` locally |
| General limit | `GET /api/v1/products` 6× (Runner, 6 iterations) | 6th: `429`, `RATE_LIMITED`, `Retry-After` |
| Sign-in limit | `POST /api/v1/auth/login` `{"email":"you@example.com","password":"Wrong123"}` 4× | 4th: `429 "Too many failed sign-in attempts…"`; a correct password doesn't count |
| Operator injection | `POST /api/v1/auth/login` `{"email":{"$ne":null},"password":{"$ne":null}}` | `400 VALIDATION_ERROR`, `errors.email`; nobody is signed in |
| Query operator | `GET /api/v1/products?$where=sleep(5000)` | `400` |
| Prototype key | raw body `{"email":"a@b.co","password":"x","__proto__":{"isAdmin":true}}` | `400` |
| Invalid email / types | `POST /api/v1/auth/register` `{"name":123,"email":"nope","password":"1","confirmPassword":"1","accountType":"customer"}` | `400`, `errors.name`, `errors.email`, `errors.password` |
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
- `DATA_ENCRYPTION_KEY` set (the same on every server, a copy kept outside Render) and the migration of existing data run:
  phone numbers, dates of birth and street addresses are stored encrypted (docs/DATA_ENCRYPTION_MIGRATION.md).
- Write `frontend/vercel.json` with the live API's address (`VITE_API_URL=… npm run headers:write`), roll the strict
  CSP out in Report-Only, then enforce it (docs/SECURITY_HEADERS.md §6). Check **Admin → Security headers**.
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
- Until `CSP_REPORT_ONLY=false`, the frontend's enforced policy is the earlier one (with `style-src 'unsafe-inline'`);
  the strict one is only reported.
- The frontend headers only apply on Vercel (`vercel.json`) and `vite preview`; the Vite dev server sends them
  without the CSP (its hot reload uses an inline script).
- Chat's per-minute message limit (services/chat.ts) is in memory, per server.
