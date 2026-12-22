# Sign-in pause after wrong passwords

After **5 wrong passwords in a row**, password sign-in for that account pauses for **15 minutes**. It starts again by
itself; nobody has to unlock anything.

## How it works

`POST /api/v1/auth/login` → IP limit → validation → limit per IP and email → controller:

1. `takeAttempt()` (`services/signInLock.ts`) counts the try in one atomic update, **before** the password is compared.
   During a pause it refuses instead: `423`, and the password isn't looked at.
2. The password is compared with bcrypt, as before.
3. Right: `clearAttempts()` sets the counter to zero, then the session or the [two-step](TWO_FACTOR.md) code follows.
   Wrong: `401` with the tries left, or `423` if it was the fifth.

- Because a try is counted first, 20 requests at the same moment still get only 5 passwords compared.
- Tries during a pause change nothing: it doesn't get longer.
- The first try after a pause starts a new series of 5. Wrong passwords older than 25 hours are forgotten.
- Devices that are already signed in stay signed in.

**Why 5 and 15 minutes?** Five leaves room for typos and a forgotten capital letter. At most 5 guesses per 15 minutes is
480 a day, useless against a password that follows the rules, while the real owner is never kept out for long.

## What ends a pause early

- resetting the password (`/forgot-password`): it proves who owns the inbox
- changing the password on a device that is still signed in
- for an admin account: `npm run create-admin -- --reset-password`

Google sign-in keeps working during a pause, as no password is involved. So does a two-step sign-in that is already
waiting for its code: its password was right.

There is no unlock button for admins, because the project has no user management or audit log yet. When it gets them,
call `clearAttempts({ userId })`.

## Data

On `User`, all `select: false` and never sent to a client. Accounts from before need no migration: a missing field counts
as zero.

| Field | |
|---|---|
| `failedLoginAttempts` | wrong passwords in a row, default `0` |
| `lockedUntil` | end of the pause, or `null` |
| `lastFailedLoginAt` | time of the last one, or `null` |

`UnknownSignIn` keeps the same counters for emails **without** an account, so that the form doesn't tell which emails
have one. It holds an HMAC of the email, never the address, and a TTL index deletes each row after 25 hours. No user is
created.

## API

Wrong password (or unknown email), `401`:

```json
{ "success": false, "code": "INVALID_CREDENTIALS", "message": "Invalid email or password", "attemptsLeft": 3 }
```

Paused, `423` with a `Retry-After` header:

```json
{
  "success": false,
  "code": "ACCOUNT_TEMPORARILY_LOCKED",
  "message": "Your sign-in has been temporarily paused because of 5 unsuccessful password attempts. Please try again after 15 minutes.",
  "lockedUntil": "2026-12-13T10:30:00.000Z",
  "retryAfter": 900
}
```

`retryAfter` is in seconds, as in every other reply that has it. Use it for a countdown instead of `lockedUntil`: the
visitor's clock may be wrong.

## Limits per network

| Limit | Default | Setting |
|---|---|---|
| Failed sign-ins per IP per 15 minutes, all accounts together | 5 | `LOGIN_RATE_LIMIT` |
| Wrong passwords per IP **for one email** per 24 hours | 15 | `LOGIN_GUESS_DAILY_LIMIT` |

Both answer `429 RATE_LIMITED`. The second one protects the owner: after three pauses an attacker's tries no longer reach
the account, so they can't keep it paused. A password reset from the same IP clears it.

## Sign-in page

`components/auth/SignInPausedNotice.tsx` counts down, and the button is off until zero. The pause belongs to the typed
email, so another account can still sign in. It is kept in `sessionStorage` (`utils/signInPause.ts`) and survives a
refresh. With one or two tries left, the form says so. All of this is only for show: the server decides.

## Email

The owner gets "Security Alert: Your Account Sign-in Has Been Temporarily Paused" with the time and a link to reset the
password, at most once per day (UTC) however many pauses there are. Nothing is sent for an email without an account.

## Settings

| Setting in `backend/.env` | Default | Allowed |
|---|---|---|
| `LOGIN_MAX_ATTEMPTS` | `5` | 3 to 20 |
| `LOGIN_LOCK_MINUTES` | `15` | 1 to 1440 |

Restart the server afterwards. A pause that is already running keeps its end time. Keep `LOGIN_GUESS_DAILY_LIMIT` at two
or three times `LOGIN_MAX_ATTEMPTS`, and set `TRUST_PROXY` correctly behind a proxy, or all visitors share one IP.

## Known limits

- An attacker with many IP addresses can still pause an account again and again. The owner can get in with a password
  reset or Google. A CAPTCHA would be the next step.
- The limits per network are kept in memory: they restart with the server, and each instance has its own. The pause
  itself is in the database.

## Tests

`backend/test/signInLock.test.ts`
