# Two-step sign-in (email code)

Optional. A user turns it on under **My account → Password & security → Two-step sign-in**. From then on every
sign-in, with the password or with Google, also takes a 6-digit code from an email. It is part of the normal
sign-in ([AUTHENTICATION.md](AUTHENTICATION.md)): the session, tokens and cookie at the end are the same ones.

## How it works

```
POST /login (or /google) ── off ──> 200 { data: { accessToken, user } } + refresh cookie
                         └─ on ───> 202 { data: { twoFactorRequired: true, challenge } }   code emailed, no session
                                        │  /verify-identity page
                                        ▼
POST /two-factor/verify { challengeToken, code } ──> 200 { data: { accessToken, user } } + refresh cookie
```

- **Turning it on** takes the current password and then a code from the account's address, so nobody locks
  themselves out with an inbox they can't open. Nothing is on before the code is accepted.
- **Turning it off** takes the current password. Sign-ins that are waiting for a code end.
- Both send a security alert. Devices that are already signed in stay signed in.
- Accounts made with Google have no password: they set one first (the form above on the same page).
- **The email address can't change while it is on** (`409`, with the reason at the email box). Changing it takes no
  password, so it would be a way around the codes, and a typo would lock the owner out.
- A password change or reset ends sign-ins that are waiting for a code. Two-step sign-in itself stays on.

## Endpoints

All under `/api/v1/auth/two-factor`. Types: `shared/src/auth.ts`.

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| PATCH | `/enable` | Bearer | `currentPassword` | `200 { data: { challenge } }`, code emailed, still off |
| POST | `/enable/verify` | Bearer | `challengeToken`, `code` | `200 { message, user }`, on |
| PATCH | `/disable` | Bearer | `currentPassword` | `200 { message, user }`, off |
| POST | `/verify` | challenge token | `challengeToken`, `code` | `200 { data: { accessToken, user } }` + cookie |
| POST | `/resend` | challenge token | `challengeToken` | `200 { data: { challenge } }`, the old code stops working |

`challenge` is `{ challengeToken, email (partly hidden), codeLength, expiresIn, resendIn, maxAttempts }`, times in
seconds. Whether it is on is `user.twoFactorEnabled` in every reply with a user.

| code | status | when |
|---|---|---|
| `OTP_INVALID` | 400 | wrong code (`attemptsLeft`) |
| `OTP_LOCKED` | 429 | 5 wrong codes: request a new one |
| `OTP_EXPIRED`, `OTP_USED` | 400 | older than 5 minutes / already used |
| `OTP_COOLDOWN`, `OTP_LIMIT` | 429 | too soon / too many codes (`retryAfter`) |
| `SESSION_INVALID` | 400 | unknown, replaced or too old challenge: enter the password again |
| `EMAIL_SEND_FAILED` | 503 | the code couldn't be emailed; nobody is signed in, and it doesn't count |
| `VALIDATION_ERROR` | 400 | e.g. `errors.currentPassword` for a wrong password |
| `PASSWORD_REQUIRED` | 403 | the account has no password yet |
| `TWO_FACTOR_ALREADY_ENABLED`, `TWO_FACTOR_NOT_ENABLED` | 409 | nothing to change |
| `RATE_LIMITED` | 429 | see below (`retryAfter`) |

## Limits

| What | Limit | Setting |
|---|---|---|
| Life of a code | 5 minutes | `TWO_FACTOR_OTP_EXPIRY_MINUTES` |
| Wrong tries per code | 5 | `OTP_MAX_ATTEMPTS` |
| Between two codes | 60 seconds | `OTP_RESEND_COOLDOWN_SECONDS` |
| Codes per account per hour | 5, starts again after a finished sign-in | `OTP_MAX_SENDS_PER_HOUR` |
| Codes per account per day | 20 | `TWO_FACTOR_MAX_SENDS_PER_DAY` |
| Time to finish after the password | 15 minutes | |
| Checks per IP per 15 minutes | 30 | `TWO_FACTOR_VERIFY_RATE_LIMIT` |
| Resends per IP per 15 minutes | 10 | `TWO_FACTOR_RESEND_RATE_LIMIT` |
| Turning on or off, per account per 15 minutes | 10 | `TWO_FACTOR_SETTINGS_RATE_LIMIT` |
| Failed passwords per IP per 15 minutes | 5 | `LOGIN_RATE_LIMIT` |

Entering the password again within the 60 seconds doesn't send another email: the code that was just sent moves to
the new attempt, with its wrong tries. Nothing locks an account for good, and a password reset clears the counters.

## Database

No migration is needed. Users saved before this have none of the new fields, which counts as off.

- `users`: `twoFactorEnabled` (default `false`), `twoFactorMethod` (`"email"` or `null`), `twoFactorEnabledAt`.
- `twofactorchallenges` (`models/TwoFactorChallenge.ts`): one row per user and purpose (`login`, `enable`), so a
  new code always replaces the old one. Unique indexes on `user + purpose` and `tokenHash`. A TTL index on
  `expiresAt` deletes rows about a day after the first code; used rows are kept until then only for the daily limit.

## Security

- No access token, refresh token or cookie exists before the code is accepted. The challenge token opens nothing:
  it only says which sign-in a code belongs to.
- Codes come from `crypto.randomInt`. The database has an HMAC of the code, bound to its row, and a SHA-256 hash of
  the challenge token. Codes and tokens are never logged.
- Each try is counted before the code is compared (in constant time), in one atomic update. The code is used up by
  another one, so of several identical requests only one gets a session.
- The user always comes from the challenge row or the access token, never from the request.
- Whether an account uses two-step sign-in is only told after the right password.
- Wrong codes don't count as [wrong passwords](ACCOUNT_LOCKOUT.md), and no code is sent while sign-in is paused.

The code goes to the same inbox as password reset codes. Someone who controls that inbox can do both, so it protects
against a stolen password, not against a stolen email account.

**Lost inbox.** An admin account gets back in with `npm run create-admin -- --reset-password`, which also turns
two-step sign-in off. For other accounts someone with database access has to set `twoFactorEnabled` to `false`, after
checking who is asking.

## Email

Uses the `EMAIL_*` settings of [EMAIL.md](EMAIL.md). The template is `twoStepCodeEmail` in `views/emails/authEmails.ts`.
See it with `npm run email:preview` (`twoStepSignIn.html`, `twoStepSetup.html`).

## Code map

| Layer | File |
|---|---|
| Model | `backend/src/models/TwoFactorChallenge.ts`, fields in `User.js` |
| Service | `backend/src/services/twoFactor.ts` |
| Controller | `backend/src/controllers/twoFactorController.ts`; `askForCode` is called by `authController` and `googleAuthController` |
| Validator, routes | `backend/src/validators/twoFactorValidator.ts`, `backend/src/routes/authRoutes.js` |
| Pages | `frontend/src/pages/TwoFactorPage.tsx`, `components/account/TwoFactorPanel.tsx` and `TwoFactorDialog.tsx` |
| Shared form, state | `components/auth/TwoFactorCodeForm.tsx`, `utils/pendingTwoFactor.ts`, `api/twoFactorApi.ts` |

## Testing

`cd backend && npm test` (`test/twoFactor.test.ts`, with an in-memory database and no real email). By hand: turn it on,
sign in from another browser, try a wrong code, wait for **Resend code**, then turn it off.
