# Authentication

ShopSphere signs users in with two tokens:

| | Access token | Refresh token |
|---|---|---|
| What | JWT (HS256), claims `sub` (user id), `sid` (session id), `role`, `typ: "access"` | 48 random bytes (base64url, 64 characters) |
| Lifetime | 15 minutes (`JWT_ACCESS_EXPIRES_IN`) | 7 days, renewed on each use (`REFRESH_TOKEN_EXPIRES_IN`), at most 30 days per sign-in (`SESSION_MAX_AGE`) |
| Where in the browser | JavaScript memory only | `ss_refresh` cookie: `HttpOnly`, `Secure` in production, `SameSite` from `COOKIE_SAME_SITE`, `Path=/api/v1/auth` |
| Sent as | `Authorization: Bearer <token>` | Cookie, only to `/api/v1/auth/*` |
| Stored on the server | Not stored | SHA-256 hash only (`refreshtokens` collection) |

Neither token is ever written to `localStorage` or `sessionStorage`. The refresh token never
appears in a JSON response.

## Code map (MVC)

| Layer | File | Role |
|---|---|---|
| Model | `backend/src/models/RefreshToken.ts` | One document per refresh token; `family` = session |
| Service | `backend/src/services/sessionService.ts` | Start, rotate (reuse detection), revoke, list sessions |
| Controllers | `controllers/authController.ts` (login), `registrationController.ts` (sign-up), `googleAuthController.ts`, `sessionController.ts` (refresh, logout, sessions) | HTTP in and out |
| Routes | `backend/src/routes/authRoutes.js` | URL → middleware → controller |
| Middleware | `authMiddleware.ts` (access token), `cookieAuthMiddleware.ts` (CSRF guard, `no-store`), `rateLimitMiddleware.ts` | |
| Config / utils | `config/authConfig.ts`, `config/cors.ts`, `utils/accessToken.ts`, `utils/refreshCookie.ts`, `utils/userAgent.ts` | |
| Frontend | `utils/accessToken.ts` (memory store), `api/session.ts` (refresh), `api/client.ts` (retry), `context/AuthContext.jsx`, `components/account/SessionList.tsx` | |

## Workflows

### Registration

1. `POST /api/v1/auth/register` validates the form, hashes the password (bcrypt, 12 rounds) into a
   *pending* registration and emails a 6-digit code. The reply is the same whether or not the
   email already has an account (the owner of an existing account gets a notice instead of a code).
2. `POST /api/v1/auth/verify-otp` checks the code, creates the user, **starts a session** and replies
   `201 { data: { accessToken, user } }` with the refresh cookie.

### Login

`POST /api/v1/auth/login { email, password, remember }`

- Wrong password and unknown email give the same `401 Invalid email or password`, after the same
  bcrypt work (no account discovery by message or timing).
- 5 wrong passwords in a row pause password sign-in for 15 minutes: `423 ACCOUNT_TEMPORARILY_LOCKED`. See
  [ACCOUNT_LOCKOUT.md](ACCOUNT_LOCKOUT.md).
- On success a new session (token family) is created: refresh cookie + `200 { data: { accessToken, user } }`.
- A sign-in from a new browser is emailed to the owner, and the browser gets a device cookie: [DEVICES.md](DEVICES.md).
- `remember: false` ("Keep me signed in" unticked) makes the cookie a browser-session cookie.
- Google sign-in (`POST /api/v1/auth/google`) ends the same way.
- With [two-step sign-in](TWO_FACTOR.md) on, both answer `202` with a challenge instead and email a code. The session
  starts in `POST /api/v1/auth/two-factor/verify`.
- `loginAs: "customer" | "seller" | "admin"` (the form's **Buyer** / **Seller** / **Admin** option) lets only that kind
  of account in; others get `403 WRONG_ACCOUNT_TYPE` (`NOT_ADMIN` for `admin`) and no session, and the message names the
  right option. Checked after the password, so a wrong password reveals nothing. It never grants a role.
- The Google button is there for buyers and sellers and sends `loginAs: "customer"` or `"seller"`; the other kind of
  account is refused the same way. Admins have no Google button.
- A new Google account becomes a customer, or a seller with `loginAs: "seller"`.
- Buyers and sellers fill in the same sign-up form. A new seller account has no shop (`user.seller` is `null`) until its
  name and details are saved in the Seller Center (`PUT /api/v1/seller/shop`). That is the application: admins are
  told, and the shop waits for approval. `shopName` sent with `POST /auth/register` still opens the shop right away.

### Admin account

Public sign-up can't create an admin. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (optionally
`ADMIN_NAME`) in `backend/.env`; the server creates the account on its next start, or run
`npm run create-admin`. An existing account is left alone, so a password changed on the site
survives restarts. Forgotten password: `npm run create-admin -- --reset-password`
(this also turns two-step sign-in off).

The address isn't verified, so it can't be used to get in: password-reset emails and Google
linking are refused for admins with an unverified email. `npm run make-admin -- <email>`
promotes an existing account instead.

### Calling the API

`authMiddleware` verifies the JWT (signature, expiry, issuer, `typ`), then loads the user and checks
that the session (`sid`) is still live, so signing out takes effect immediately, not after 15 minutes.
It sets `req.user = { id, role, sessionId }`; `authorize('admin')` etc. work as before.

Each `401` has a `code`:

| code | meaning | frontend |
|---|---|---|
| `NO_TOKEN`, `TOKEN_EXPIRED`, `TOKEN_INVALID` | the access token is missing / old | refresh, retry once |
| `SESSION_REVOKED`, `ACCOUNT_DISABLED`, `USER_NOT_FOUND` | the session is over | sign out, login page |

### Refresh token rotation

`POST /api/v1/auth/refresh` (cookie + header `X-Requested-With: XMLHttpRequest`)

1. Read the cookie; none → `401 REFRESH_TOKEN_MISSING`.
2. Hash it and **atomically claim** it: one `findOneAndUpdate` that matches only an active token
   (not rotated, not revoked, not expired) and marks it rotated. Of several requests with the same
   token, only one can win.
3. Winner: create the next token in the same family, link `replacedBy`, set the new cookie, sign a
   new access token → `200 { data: { accessToken } }`.
4. Not claimable:
   - unknown → `REFRESH_TOKEN_INVALID`; expired → `REFRESH_TOKEN_EXPIRED`; revoked → `SESSION_REVOKED`
   - **rotated less than `REFRESH_REUSE_GRACE_SECONDS` (10 s) ago**: a race (two tabs, a double
     request). It gets an access token but no new cookie; the browser already holds the winner's.
   - **rotated earlier: reuse detected.** Somebody replayed an old token, so the whole family is
     revoked (`reuse_detected`): the attacker's copy and the user's current token both stop working,
     and the user signs in again. Logged without the token.
5. If a sign-out races a rotation, the rotation notices it afterwards and revokes the new token too.

### Logout

- `POST /api/v1/auth/logout`: revokes the cookie's session (all its tokens) and clears the cookie. It
  needs no access token, so it works after the access token expired.
- `POST /api/v1/auth/logout-all` (access token): revokes every session of the user.
- Single sessions, and everywhere else: see [Active sessions](#active-sessions).
- Changing the password revokes every other session.

### Active sessions

**My account → Password & security → Active sessions** lists where the account is signed in, with "Sign out" for each
and "Sign out everywhere else".

- A session is a token family in `RefreshToken`: there is no separate collection. Its id (`family`) is the `sid` of its
  access tokens and stays the same through every rotation, so a refresh never adds a session.
- It is **active** while it has a token that isn't rotated, revoked or expired. Only active ones are listed. A session
  starts after every required step, so not before the code of two-step sign-in.
- `DELETE /api/v1/auth/sessions/:id` ends one of the caller's own sessions. Someone else's id, an unknown one and one that
  has already ended all answer the same `404`.
- `POST /api/v1/auth/sessions/revoke-others` ends all except the one of the access token used. The request can't name
  another one to keep. Calling it again changes nothing and answers `sessionsRevoked: 0`.
- **At once:** `authMiddleware` checks the session on every request, so the access token of an ended session stops
  immediately, and its refresh token gets `SESSION_REVOKED`. A refresh running at that moment is undone.
- **Signing in again in the same browser** ends the session it replaces (`replaced`). That browser has lost the old cookie,
  for example because it was closed without "Keep me signed in", and the old session would look like another device.
  Sign-ins within the same minute leave each other alone.
- "Last active" is the latest sign-in or refresh, so it can be up to 15 minutes behind. The location is only known when
  [it is set up](DEVICES.md#approximate-location-optional).
- **Clean-up:** MongoDB deletes every token when it expires (TTL index on `expiresAt`), also revoked ones. No job is
  needed.

[Recognised devices](DEVICES.md) is the list below it. Signing out ends a session; the browser stays recognised. Revoking a
device also means that its next sign-in is emailed to the owner.

### Forgot password

`/forgot-password` page: email → 6-digit code → new password → done. Code:
`controllers/passwordResetController.ts`, model `models/PasswordReset.ts` (one request per email).

1. `POST /api/v1/auth/forgot-password { email }`: if the email has an active account, a code
   (`crypto.randomInt`) is emailed; it expires in 10 minutes. The database stores an HMAC-SHA256
   of it bound to the request row, never the code. Asking again is the "resend": a new code
   replaces the old one, after a 60 s cooldown and at most 5 codes per hour per email.
   - **No account discovery:** an unknown (or deactivated) email gets the same reply and a decoy
     request whose code can never match, so the next step also answers the same. The email is
     sent in the background, so response times are equal too. If sending fails, the error is
     logged (never the code) and the cooldown is lifted so the user can ask again.
2. `POST /api/v1/auth/verify-reset-code { email, code }`: each attempt is counted atomically before
   the check (5 per code; then the code is void). A correct code is deleted in the same update that
   issues a **reset token** (32 random bytes, stored as SHA-256, valid 10 minutes).
3. `POST /api/v1/auth/reset-password { resetToken, newPassword, confirmPassword }`: the password rules
   are checked first (a typo doesn't spend the token), then the token is claimed atomically
   (one use). The new password is hashed by bcrypt, other reset requests are deleted, **every
   session is revoked**, and a "password changed" email is sent.

The frontend keeps the reset token in component state only (never in storage); the email and
countdowns are in `sessionStorage` (`utils/pendingReset.ts`) so a refresh on the code step works.

| code | status | when |
|---|---|---|
| `VALIDATION_ERROR` | 400 | bad email / code format, weak or mismatched password (`errors` per field) |
| `OTP_COOLDOWN`, `OTP_LIMIT` | 429 | resend too soon / too many codes this hour (`retryAfter`) |
| `OTP_INVALID` | 400 | wrong code (`attemptsLeft`) |
| `OTP_LOCKED` | 429 | 5 wrong codes: request a new one |
| `OTP_EXPIRED`, `OTP_USED` | 400 | code expired / already used |
| `RESET_TOKEN_MISSING`, `RESET_TOKEN_INVALID`, `RESET_TOKEN_EXPIRED`, `RESET_TOKEN_USED` | 400 | reset step can't continue: start again |
| `EMAIL_UNAVAILABLE` | 503 | SMTP isn't configured |

## API reference

| Method | Path | Auth | Success |
|---|---|---|---|
| POST | `/api/v1/auth/register` | none | `202 { verification }` |
| POST | `/api/v1/auth/verify-otp` | none | `201 { data: { accessToken, user } }` + cookie |
| POST | `/api/v1/auth/login` | none | `200 { data: { accessToken, user } }` + cookie, or `202` with a two-step challenge |
| | `/api/v1/auth/two-factor/*` | | see [TWO_FACTOR.md](TWO_FACTOR.md) |
| POST | `/api/v1/auth/google` | none | `200/201 { data: { accessToken, user, isNewUser } }` + cookie |
| POST | `/api/v1/auth/refresh` | cookie + CSRF header | `200 { data: { accessToken } }` + rotated cookie |
| POST | `/api/v1/auth/logout` | cookie + CSRF header | `200`, cookie cleared |
| POST | `/api/v1/auth/logout-all` | Bearer | `200 { data: { sessionsRevoked } }`, cookie cleared |
| GET | `/api/v1/auth/sessions` | Bearer | `200 { data: { sessions: [{ id, device, browserVersion, ip, location, signedInAt, lastActiveAt, expiresAt, current }] } }` |
| POST | `/api/v1/auth/sessions/revoke-others` | Bearer | `200 { message, data: { sessionsRevoked } }`; this session stays |
| DELETE | `/api/v1/auth/sessions/:id` | Bearer | `200 { data: { current } }`; `404` for unknown / other users' sessions |
| | `/api/v1/auth/devices/*` | Bearer | see [DEVICES.md](DEVICES.md) |
| GET | `/api/v1/auth/me` | Bearer | `200 { user }` |
| POST | `/api/v1/auth/forgot-password` | none | `200 { message, verification }` (always the same) |
| POST | `/api/v1/auth/verify-reset-code` | none | `200 { data: { resetToken, expiresIn } }` |
| POST | `/api/v1/auth/reset-password` | reset token | `200 { message }` |

Example login reply:

```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIs…",
    "user": { "id": "665f…", "name": "Rahim Ahmed", "email": "rahim@example.com", "role": "customer" }
  }
}
```

## Security measures

- **CSRF**: the cookie endpoints require `X-Requested-With: XMLHttpRequest`. A browser can't add a
  custom header to a cross-site request without a CORS preflight, and only trusted origins pass the
  preflight. A present `Origin` header must also be trusted or same-origin. `SameSite` is a third layer.
- **CORS**: credentials are allowed only for the origins in `CLIENT_URL` (in development also any
  `http://localhost:*` / `http://127.0.0.1:*`). Other origins can read only the public API, without cookies.
- **Rate limits** per IP per 15 minutes: failed logins 5 (`LOGIN_RATE_LIMIT`), refresh 60
  (`REFRESH_RATE_LIMIT`), plus the existing sign-up limits. Also 15 wrong passwords per IP for one email per day,
  and 100 requests per account to the sessions and devices endpoints (`DEVICE_RATE_LIMIT`).
- Token responses are sent with `Cache-Control: no-store`.
- Tokens from before this system (7-day JWTs without `sid`) are rejected.
- `TTL` index on `expiresAt` deletes old tokens; indexes on `tokenHash` (unique), `family`, `user`.
- Error responses never carry stack traces or internal error messages; those go to the server's log.

## Frontend

- `utils/accessToken.ts` keeps the access token in a module variable. A non-secret flag
  (`localStorage.ss_session = 1`) records that this browser may have a session, so guests don't
  call `/refresh` on every page load.
- `api/client.ts` sends `credentials: 'include'` and the CSRF header on every call. On a renewable
  `401` it calls `refreshAccessToken()` and retries the request **once**. Auth endpoints are never
  retried, so a refresh can't loop.
- `api/session.ts` runs at most one refresh at a time: parallel failing requests wait for the same
  refresh (checked: 3 parallel calls → 3 × 401, 1 refresh, 3 × 200). Across tabs, the Web Locks
  API serialises refreshes.
- `AuthContext` restores the session on load (refresh → `/auth/me`), keeps tabs in step with a
  `BroadcastChannel`, and when a session ends without the user signing out it clears the user.
  Protected pages then redirect to `/login`, which says why and returns the user to where they were.

## Local development

```bash
cd backend && npm install && npm run dev      # http://localhost:3000
cd frontend && npm install && npm run dev     # http://127.0.0.1:5173 (Vite proxies /api)
cd backend && npm test                        # auth test suite, in-memory MongoDB
```

Locally the frontend and API share the origin through the Vite proxy, so the defaults
(`SameSite=Lax`, not `Secure`, `CLIENT_URL` unset) work over plain http.

## Production

Two layouts work:

1. **Recommended: same site.** Proxy `/api` through the frontend's domain (e.g. a Vercel rewrite of
   `/api/v1/:path*` to the Render URL), leave `VITE_API_URL` empty and set `COOKIE_SAME_SITE=lax`. The
   cookie is first-party, so browsers that block third-party cookies (Safari, Firefox strict mode)
   keep the session.
2. **Different sites** (Vercel calls Render directly, `VITE_API_URL=https://…onrender.com`): set
   `COOKIE_SAME_SITE=none` (always `Secure`) and `CLIENT_URL=https://<your-site>.vercel.app`.
   `render.yaml` is set up this way. Browsers that block third-party cookies won't keep sessions
   across reloads in this layout.

Either way: `NODE_ENV=production`, a long random `JWT_ACCESS_SECRET`, and HTTPS.

| Variable | Default | |
|---|---|---|
| `JWT_ACCESS_SECRET` | (required; falls back to `JWT_SECRET`) | at least 32 random characters |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | |
| `REFRESH_TOKEN_EXPIRES_IN` | `7d` | renewed on each use |
| `SESSION_MAX_AGE` | `30d` | hard limit per sign-in |
| `REFRESH_REUSE_GRACE_SECONDS` | `10` | `0` disables the race allowance |
| `CLIENT_URL` | unset | frontend origin(s), comma-separated |
| `COOKIE_SAME_SITE` | `lax` | `strict`, `lax` or `none` |
| `COOKIE_SECURE` | `true` in production | forced `true` with `SameSite=None` |
| `LOGIN_RATE_LIMIT` / `REFRESH_RATE_LIMIT` | `5` / `60` | per IP per 15 minutes |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_LOCK_MINUTES` / `LOGIN_GUESS_DAILY_LIMIT` | `5` / `15` / `15` | [ACCOUNT_LOCKOUT.md](ACCOUNT_LOCKOUT.md) |
| `RESET_OTP_EXPIRY_MINUTES` / `RESET_TOKEN_EXPIRY_MINUTES` | `10` / `10` | forgot password |
| `FORGOT_PASSWORD_RATE_LIMIT` / `RESET_VERIFY_RATE_LIMIT` / `RESET_PASSWORD_RATE_LIMIT` | `10` / `30` / `10` | per IP per 15 minutes |
