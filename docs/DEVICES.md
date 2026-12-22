# Recognised devices and the new-device email

When someone signs in from a browser the account hasn't been used in before, the owner gets an email: "Security Alert:
New Device Sign-in Detected". All known browsers are listed under **My account → Password & security → Recognised
devices**, where access can be revoked.

## How a device is recognised

A random token (32 bytes) in the `ss_device` cookie, and nothing else. The user agent only describes the device ("Chrome
on Windows"), because a sender can put anything in it. There is no browser fingerprinting.

- The cookie is `HttpOnly`, has the same `Secure`, `SameSite` and path (`/api/v1/auth`) as the refresh cookie, and lasts 180
  days from the latest sign-in. It stays after signing out.
- The database has only the token's SHA-256 hash. The token is never in a reply, an email or a log.
- It opens nothing: the password, and the emailed code if [two-step sign-in](TWO_FACTOR.md) is on, are always needed.
- Each account has its own token, so on a shared computer people don't affect each other. The cookie holds the tokens of
  the last 5 accounts.

## What happens at a sign-in

Every way in ends in `openSession()` (`controllers/sessionController.ts`): password, Google, sign-up, and two-step sign-in
after its code. So nothing here runs for a wrong password, during a [pause](ACCOUNT_LOCKOUT.md), or before the code.

1. `recognizeDevice()` (`services/deviceService.ts`) looks for a row of **this user** with the hash of a token from the
   cookie, not revoked and not expired.
2. **Known:** the last-seen time, user agent and IP address are updated. No email.
3. **New** (no token, unknown, revoked or expired): a new row and a new token.
4. The session starts, and remembers the device (`RefreshToken.device`).
5. In the background, for a new device: the approximate location is looked up if that is set up, and the email is queued.

If step 1 to 3 fail, the error is logged and the sign-in goes on without a device. Location and email can never delay or
refuse it.

| Case | Email |
|---|---|
| New account, at sign-up | no |
| First sign-in of an older account after this feature was deployed | yes, once per browser |
| Session that was already running at that time | no: it joins the list when its access token is renewed |
| Private window, or cookies deleted | yes |
| Browser that refuses cookies | one a day per kind of browser and IP address |
| Parallel sign-ins | one |
| After a device was revoked or removed | yes, always |

## Data

**`UserDevice`** (new): `user`, `tokenHash`, `userAgent`, `ip`, `location`, `firstSeenAt`, `lastSeenAt`, `revokedAt`,
`expiresAt`. Unique on `user + tokenHash`. A TTL index deletes a device 180 days after its last use. An account keeps at
most 30; the least recently used make room.

**`RefreshToken.device`**: the device of the session. **`User.devicesRevokedAt`**: when a device was last revoked, so that
the next alert isn't taken for a duplicate.

No migration is needed: missing fields count as empty, and the indexes are created when the server starts.

## API

All need an access token and only see the caller's own devices: an unknown id, a malformed one and someone else's all
answer the same `404`. Limit: 100 requests per account per 15 minutes, shared with `/api/v1/auth/sessions`.

| Method | Path | |
|---|---|---|
| GET | `/api/v1/auth/devices` | `{ data: { devices } }`, this device first |
| GET | `/api/v1/auth/devices/:deviceId` | `{ data: { device } }`, with its `sessions` |
| POST | `/api/v1/auth/devices/:deviceId/sign-out` | ends its sessions; it stays recognised |
| POST | `/api/v1/auth/devices/:deviceId/revoke` | ends its sessions, and it is no longer recognised; stays in the list |
| DELETE | `/api/v1/auth/devices/:deviceId` | the same, and it leaves the list |
| POST | `/api/v1/auth/devices/revoke-all` | revokes every device except this one; `{ data: { devicesRevoked, sessionsRevoked } }` |

The changes to one device answer `{ data: { current } }`; `current: true` means the caller is signed out too.

```json
{
  "id": "675b…",
  "device": { "browser": "Chrome", "os": "Windows", "type": "desktop" },
  "browserVersion": "140",
  "ip": "203.0.113.5",
  "location": "Dhaka, Bangladesh",
  "firstSeenAt": "2026-12-01T08:00:00.000Z",
  "lastSeenAt": "2026-12-13T10:30:00.000Z",
  "status": "trusted",
  "signedIn": true,
  "current": true
}
```

## Revoking

The device is marked first, then all its sessions end. `authMiddleware` checks the session on every request, so access
tokens stop at once, not after 15 minutes. Other devices stay signed in. The old token is never accepted again: a later
sign-in gets a new one, and an email.

Someone who knows the password can still sign in on a revoked device. That is why the page and the email say to change the
password.

## Email

It goes through the normal queue ([EMAIL.md](EMAIL.md)): retries, and no duplicates thanks to the job's `key`. Template:
`securityAlert`, event `new_device`. `npm run email:preview` writes it as `newDevice`. `CLIENT_URL` is needed for the
button.

## Approximate location (optional)

Off by default, and shown as "Unavailable". Turning it on sends visitors' IP addresses to another company: check its terms
and mention it in the privacy policy. Set the address of any service that answers with JSON:

```bash
IP_LOCATION_URL=https://ipapi.co/{ip}/json/
```

It must be `https` and contain `{ip}`. Used are `city`, and `country_name` or `country` (a name or a two-letter code);
everything else, such as coordinates, is ignored. Private and local addresses are never sent. After 3 seconds it gives up.

The IP address follows `TRUST_PROXY`. Set it to the real number of proxies, or visitors could choose their own address.

## Settings (`backend/.env`)

| Variable | Default | |
|---|---|---|
| `DEVICE_RETENTION_DAYS` | `180` | 30 to 400 |
| `DEVICE_RATE_LIMIT` | `100` | per account per 15 minutes |
| `IP_LOCATION_URL` | unset | see above |

## Known limits

- Someone who copies the cookie **and** knows the password isn't reported as a new device.
- Two sign-ins at the same moment in a brand new browser give two entries in the list, one of which is never used again.
- With the same kind of browser at the same IP address as another new device that day, no second email is sent (unless a
  device was revoked in between). The device is in the list all the same.

## Tests

`backend/test/devices.test.ts`
