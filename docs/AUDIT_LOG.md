# Audit log and security events

ShopSphere records who did what, from where and when: sign-ins, account changes, store activity and refused
requests. Admins read everything under **Admin → Audit logs**. Every user sees their own history under
**Account → Password & security → Recent activity**.

The server writes the records itself. No API endpoint creates, changes or deletes one.

Who read flagged assistant chats is in a log of its own, for super admins only: [FLAGGED_CHATS.md](FLAGGED_CHATS.md).

## Files

| Part | File |
| --- | --- |
| Model (immutable) | `backend/src/models/AuditLog.ts` |
| Writing and reading | `backend/src/services/auditLog.ts` |
| Query validation | `backend/src/validators/auditLogValidator.ts` |
| Controller / routes | `backend/src/controllers/auditLogController.ts`, `backend/src/routes/auditLogRoutes.ts` (mounted at `/api/v1/audit-logs`) |
| API contract | `shared/src/auditLog.ts` |
| Admin page | `frontend/src/pages/admin/AdminAuditLogsPage.tsx`, `components/admin/AuditLogDetailsDialog.tsx`, `components/admin/AuditBadges.tsx` |
| User's own history | `frontend/src/components/account/ActivityHistory.tsx` (on `pages/account/AccountSecurity.tsx`) |
| Labels / styles | `frontend/src/utils/auditLog.ts`, `frontend/src/styles/audit.css` |
| Tests | `backend/test/auditLog.test.ts` |

`AdminAuditLog` (block and unblock, shown on the user details page) is unchanged. Blocking and unblocking now
also go into the general audit log.

## Schema: `auditlogs`

| Field | Type | Notes |
| --- | --- | --- |
| `userId` | ObjectId \| null | Who did it. For an admin action this is the admin; the target is in `resourceId`. null when nobody was signed in. |
| `userName`, `userEmail` | string | Copied at the time. Blanked when the account is deleted. |
| `action` | string | e.g. `auth.login`. Full list below. |
| `category` | `authentication` \| `user` \| `business` \| `security` | |
| `description` | string ≤ 300 | Plain-language summary. |
| `resourceType`, `resourceId` | string | e.g. `order` + its id, `session`, `product`, `api`. |
| `ipAddress` | string | `req.ip`, which follows `TRUST_PROXY`. `::ffff:` is removed. |
| `userAgent` | string ≤ 300 | |
| `status` | `SUCCESS` \| `FAILED` \| `WARNING` | |
| `severity` | `info` \| `low` \| `medium` \| `high` | Set for security events. |
| `metadata` | flat object | Cleaned before it is saved (see below). |
| `createdAt` | Date | No `updatedAt`: records never change. |

Indexes: `createdAt`, and `{userId | action | category | status | ipAddress} + createdAt`.

### Immutable

- Saving an existing document throws.
- Every update, replace and delete query through the model throws (`updateOne`, `findOneAndUpdate`,
  `deleteMany` and the rest, plus `bulkWrite`).
- Every field is `immutable` in the schema.

Two server-side exceptions go straight to the collection. Neither can be reached from a request:

1. **Account deletion.** The profile step of `services/accountClosure.ts` runs `redactAuditUser`. That person's
   records stay, but they read "Deleted user" with no email address.
2. **Retention.** Only when `AUDIT_LOG_RETENTION_DAYS` is set does `pruneAuditLogs` remove older records. It
   runs once an hour in the account jobs ticker. Without the setting nothing is ever deleted.

### What is never stored

`sanitizeMetadata` keeps flat values only: text up to 300 characters, numbers, booleans and dates, with at
most 20 keys. It drops:

- keys that name a secret: password, token, otp, secret, card, cvv, iban, authorization, cookie, hash, jwt,
  api key, credential, …code;
- values that look like a JWT, a long hex or base64 string, or a card number;
- nested objects;
- `$` and dotted keys.

The same function cleans each record again before it is sent to the page.

Controllers pass field names, not values. A profile update records `fields: name, phone`, not the new phone
number. Email changes and unknown sign-in emails are stored masked (`al***@example.com`). Refund references,
addresses and order notes are not recorded.

## Recorded events

| Category | Action | When |
| --- | --- | --- |
| authentication | `auth.login` | Every successful sign-in (password, Google, two-step code, after sign-up). Metadata: method, new device. |
| | `auth.login_failed` | Wrong password, unknown email, blocked account, refused during a pause, bad Google token |
| | `auth.logout`, `auth.logout_all`, `auth.session_revoked` | Signing out: this device, everywhere, another device |
| | `auth.password_changed` | Changed or first set. A wrong current password is recorded as FAILED. |
| | `auth.password_reset_requested` / `_completed` | Only for real accounts. The reply stays the same for every email. |
| | `auth.account_unlocked` | A password reset ended a sign-in pause |
| | `auth.two_factor_failed` | Wrong or too many sign-in codes |
| user | `user.registered` | Email sign-up verified, or a new Google account |
| | `user.profile_updated`, `user.phone_changed`, `user.email_changed` | Profile form and photo |
| | `user.deactivated` / `user.activated` | An admin blocked or unblocked an account |
| | `user.removed` | An admin removed an account |
| | `user.closure_requested` / `_cancelled`, `user.deleted` | Closing, restoring and deleting an account |
| | `user.data_export_requested` | A copy of the account's data was requested |
| business | `product.created` / `updated` / `deleted` | Admin or seller. Changed field names only. |
| | `order.placed`, `order.status_updated`, `order.cancelled`, `order.payment_updated`, `order.return_updated` | Order number, amounts and status only |
| | `seller.applied`, `seller.reviewed`, `seller.shop_updated` | Seller sign-up, admin approval or rejection, shop details |
| | `commission.updated`, `seller.commission_updated` | An admin changed the platform commission, or one shop's own rate (old and new rate) |
| security | `auth.multiple_failed_logins` | 3 wrong passwords in a row (WARNING, medium) |
| | `auth.account_locked` | Sign-in paused after 5 (WARNING, high) |
| | `auth.two_factor_enabled` / `disabled`, `auth.google_linked` | Security settings changed |
| | `security.token_invalid` | A forged or damaged access token (WARNING) |
| | `security.unauthorized` | No token, revoked session, deleted or blocked account on a protected route |
| | `security.permission_denied` | A signed-in user tried a route for another role, or signed in as admin without being one |
| | `security.new_device_login` | Sign-in from a device the account hasn't used before |
| | `security.unusual_ip_logins` | Sign-ins from `AUDIT_UNUSUAL_IP_THRESHOLD` (default 4) different IPs within 24 hours |
| | `security.refresh_token_reused` | A replaced refresh token was used again: that session was ended |

Expired access tokens are not recorded: every open tab renews one every 15 minutes.

Noisy events are throttled in memory: `token_invalid`, `unauthorized`, `permission_denied`, refusals during a
pause and bad Google tokens. One record per source, path and reason per minute, so a script can't fill the log.

**Security events** (the admin view and `/security-events`) are everything in the security category, plus every
FAILED or WARNING record. The **Security alerts** card counts security-category records that are FAILED or
WARNING.

## Writing a record (for developers)

```ts
import { audit, recordAudit } from '../services/auditLog.ts';

// Most events: not awaited, never delays the reply.
audit(req, { action: 'product.deleted', category: 'business', description: `Product deleted: ${title}`, resourceType: 'product', resourceId: id });

// Events that must not get lost: awaited, tried twice.
await recordAudit(req, { action: 'auth.password_changed', category: 'authentication', description: 'Password changed' }, { critical: true });
```

- The user comes from `req.user`, which `authMiddleware` sets from the access token. Pass `actor` only when the
  user is known some other way: a sign-in, a password reset, or a stored session or ticket. Never pass an id
  taken from the request.
- The IP address and user agent come from the request as the server sees it.
- `recordAudit` never throws. If the database refuses the record, it logs `[audit] <action> not recorded` without
  the record, and the request carries on.
- A new action goes in three places: `AuditAction` in `shared/src/auditLog.ts`, the `ACTIONS` record in the
  validator (the compiler insists), and the labels in `frontend/src/utils/auditLog.ts` (the compiler insists).

## API

Every route needs `Authorization: Bearer <access token>` and is GET only. Replies are sent with
`Cache-Control: no-store`.

| Endpoint | Who | What |
| --- | --- | --- |
| `GET /api/v1/audit-logs` | admin | Records with filters, plus `stats` |
| `GET /api/v1/audit-logs/security-events` | admin | Security events with the same filters, plus `stats` |
| `GET /api/v1/audit-logs/user/:userId` | admin | One account's records, plus `user` |
| `GET /api/v1/audit-logs/:id` | admin | One record |
| `GET /api/v1/audit-logs/my-activity` | any signed-in user | Their own records only. No metadata or raw user agent. |

Filters for the admin routes, all optional:

| Parameter | Values |
| --- | --- |
| `search` | Part of a name or email (≤ 80 characters; regex characters are treated as text) |
| `action` | One of the actions above |
| `category` | `all`, `authentication`, `user`, `business`, `security` |
| `status` | `all`, `SUCCESS`, `FAILED`, `WARNING` |
| `severity` | `all`, `info`, `low`, `medium`, `high` |
| `from`, `to` | `YYYY-MM-DD`, both days included (Bangladesh time) |
| `ip` | An exact IPv4 or IPv6 address |
| `sortOrder` | `desc` (newest, default) or `asc` |
| `page`, `limit` | From 1; `limit` 20 by default, at most 100 |

`my-activity` takes `category`, `page` and `limit` (10 by default, at most 50).

Any value outside these lists gets a 400 `VALIDATION_ERROR`. Unknown parameters are ignored. That includes
`userId` on `my-activity`, because whose activity it is comes from the session.

Examples:

```http
GET /api/v1/audit-logs?category=security&status=FAILED&from=2026-12-01&to=2026-12-16&page=1&limit=20
GET /api/v1/audit-logs/security-events?severity=high
GET /api/v1/audit-logs/user/6760a1f2c3d4e5f6a7b8c9d0?sortOrder=asc
GET /api/v1/audit-logs/6761b2e3d4c5f6a7b8c9d0e1
GET /api/v1/audit-logs/my-activity?category=authentication&page=2
```

```json
{
  "success": true,
  "total": 1,
  "page": 1,
  "pages": 1,
  "stats": { "total": 412, "successful": 380, "failed": 25, "securityAlerts": 18, "last24h": { "total": 40, "failed": 3, "securityAlerts": 2 } },
  "logs": [
    {
      "id": "6761b2e3d4c5f6a7b8c9d0e1",
      "userId": "6760a1f2c3d4e5f6a7b8c9d0",
      "userName": "Alice Rahman",
      "userEmail": "alice@example.com",
      "action": "auth.login_failed",
      "category": "authentication",
      "description": "Sign-in failed: wrong password",
      "resourceType": "user",
      "resourceId": "6760a1f2c3d4e5f6a7b8c9d0",
      "ipAddress": "203.0.113.7",
      "userAgent": "Mozilla/5.0 …",
      "device": "Chrome on Windows",
      "status": "FAILED",
      "severity": "low",
      "metadata": { "reason": "wrong_password", "attemptsLeft": 4 },
      "createdAt": "2026-12-16T07:12:03.120Z"
    }
  ]
}
```

| Response | When |
| --- | --- |
| 401 `NO_TOKEN` / `TOKEN_INVALID` / … | Not signed in |
| 403 `FORBIDDEN` | A non-admin on an admin route (also recorded as `security.permission_denied`) |
| 404 `NOT_FOUND` | Unknown or malformed id |

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `AUDIT_LOG_RETENTION_DAYS` | unset (0) | Keep forever. When set, older records are removed hourly. |
| `AUDIT_UNUSUAL_IP_THRESHOLD` | 4 | Distinct sign-in IPs in 24 hours that raise `security.unusual_ip_logins` (2–50) |
| `TRUST_PROXY` | 1 in production, else 0 | Already existed. Set it to the real number of proxies, or IP addresses can be faked with `X-Forwarded-For`. |

## Manual testing

1. Start the API and the frontend. Sign in as a customer and open **Account → Password & security**.
   **Recent activity** lists your sign-in, with the browser and IP address.
2. Sign out. Then enter a wrong password three times, and the right one once.
3. Sign in as an admin and open **Audit logs**:
   - the four cards count everything;
   - **Latest security alerts** shows the wrong passwords and the "Repeated wrong passwords" warning.
4. Use the filters (category, status, action, dates, IP, search, sort, per page). The URL changes, so
   reloading or sharing the link shows the same list.
5. Click **Details** on a row. The dialog shows the user, action, description, resource, IP address, device,
   user agent, status, time and details. Nothing secret appears.
6. Open **Security events**, filter by severity, and click an IP address to see only that address.
7. As the customer, change your name and phone and then your password. As the admin, the new records show
   field names only.
8. As the customer, open `/api/v1/audit-logs` (or `/admin/audit-logs`). The API answers 403, and the attempt
   appears as **Permission denied**.
9. Admin → Users → a user → **Audit log** opens that account's history.
10. Block and unblock a user. Both are recorded, with the admin as the user and the account as the resource.
11. Place an order as a customer, then change its status as an admin and as the seller. Each step is in the
    log.

## Limitations

- Throttling and the "unusual IPs" check are in memory, per server. With several servers each keeps its own.
- Audit writes are not in the same transaction as the change. In the rare case the database refuses the record
  twice, the change stands and the server logs `[audit] … not recorded`.
- "Unusual IPs" counts distinct addresses. It doesn't look up countries, so mobile networks that change IPs
  often can trigger it. Raise the threshold if that is noisy.
- Product, category and coupon changes by admins are recorded for products only. Categories, coupons
  and banners have their own pages and are not in the audit log yet. Admin messages are (`message.*`:
  [ADMIN_MESSAGES.md](ADMIN_MESSAGES.md)).
- Changing a user's role isn't offered in the app (only the `make-admin` script), so there is no role-change
  event.
- Sockets (chat) refuse bad tokens without an audit record. Only HTTP requests are recorded.
- The database can still change records directly (mongosh, Atlas). Use a database user without delete rights on
  `auditlogs` in production if that matters.
