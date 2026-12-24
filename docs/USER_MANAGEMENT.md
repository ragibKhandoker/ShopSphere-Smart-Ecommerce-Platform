# User management (admins)

Admins find any account, see what it has done in the shop, and block, unblock or remove it.

| Page | What it shows |
| --- | --- |
| `/admin/users` | Summary cards (total, active, blocked, new in the last 30 days), the user table with search, filters, sorting and paging |
| `/admin/users/:id` | One account: personal and account details, activity (orders, amount spent, reviews, signed-in devices), the 5 latest orders, and every block / unblock |

Both are in the **Store admin** sidebar (**Users**) and the account menu. Search, filters, sorting, page and page size
live in the URL, so Back, Refresh and a shared link show the same list.

## Rules

- **Blocking** sets `User.isActive = false` and, in the same request, ends every session of the account
  (`revokeAllSessions(id, 'account_disabled')`: refresh tokens revoked, open sockets disconnected). From then on:
  - sign-in (password, Google and the two-factor step) answers `403 ACCOUNT_DISABLED` *"This account has been blocked…"*;
  - any request with an access token that is still unexpired answers `401 ACCOUNT_DISABLED` (`authMiddleware` reads the
    user on every call);
  - refreshing a session is refused.
- **Unblocking** sets `isActive = true` and clears the block fields. Old sessions are **not** brought back: the user signs
  in again.
- An admin **can't block or unblock their own account** (`403`), and **admin accounts can't be blocked or unblocked**
  here (`403`): ShopSphere has one admin level, so no admin outranks another.
- Blocking an account that is already blocked (or unblocking an active one) answers `409 CONFLICT`; the update is atomic,
  so two admins clicking at once produce one audit entry.
- The reason is optional (≤ 300 characters) and only admins see it.
- **Removing** deletes the account for good, at once: the same steps as a closed account (`ACCOUNT_DATA.md`) without the
  grace period. Orders stay, without a profile. Afterwards **the email address can register again as a new user**;
  a blocked account keeps its address, so a blocked person can't sign up again with it. Admins and the admin's own
  account can't be removed (`403`), nor an account with orders, refunds or payments that aren't settled (`409`).
- Every block / unblock is written to the **audit log** (`AdminAuditLog`): admin, target, action, reason, how many sessions
  ended, time. The details page shows the latest 20.

## API

All under `/api/v1/admin/users`, admin access token required (`401` without one, `403` for other roles).

### `GET /api/v1/admin/users`

| Query | Values | Default |
| --- | --- | --- |
| `search` | Name, email, the full phone number (any formatting: phone numbers are encrypted, so they are matched whole through a keyed hash, see `DATA_ENCRYPTION_MIGRATION.md`), the full 24-character user ID, or its last 6+ characters (a leading `#` is ignored). Matched as text, never as a pattern. ≤ 100 chars | — |
| `status` | `all`, `active`, `blocked` | `all` |
| `role` | `all`, `customer`, `seller`, `admin` | `all` |
| `registered` | `all`, `today`, `7d`, `30d`, `90d`, `custom` | `all` |
| `from`, `to` | `YYYY-MM-DD`, with `registered=custom`, both days included (Bangladesh time) | — |
| `lastLogin` | `all`, `recent` (within 7 days), `inactive7` (signed in before, not for 7+ days), `inactive30`, `never` | `all` |
| `sortBy` | `name`, `createdAt`, `lastLoginAt`, `id` | `createdAt` |
| `sortOrder` | `asc`, `desc` | `desc` |
| `page` | ≥ 1 | 1 |
| `limit` | `10`, `20`, `50`, `100` | 20 |

```json
{ "success": true, "users": [ { "id": "…", "name": "Alice Rahman", "email": "alice@example.com", "phone": "+8801711000001",
  "avatar": "", "role": "customer", "status": "active", "isEmailVerified": true, "createdAt": "…", "lastLoginAt": "…",
  "shopName": null } ], "total": 30, "page": 1, "pages": 2 }
```

Any other value answers `400 VALIDATION_ERROR` with the field. Unknown query keys (e.g. `search[$ne]`) are ignored.

### `GET /api/v1/admin/users/stats`

```json
{ "success": true, "stats": { "total": 30, "active": 29, "blocked": 1, "newLast30Days": 6,
  "byRole": { "customer": 27, "seller": 1, "admin": 2 } } }
```

### `GET /api/v1/admin/users/:id`

The row above plus `block` (`{ at, reason, by }` while blocked), `seller` (`{ shopName, slug, status }`), `activity`
(`orders`, `spent` = total of orders that weren't cancelled, `reviews`, `activeSessions`, `recentOrders` ×5), `history`
(×20, newest first) and `canChangeStatus`. `404 NOT_FOUND` for an unknown or malformed id.

### `PATCH /api/v1/admin/users/:id/block`

Body `{ "reason": "optional, ≤ 300 chars" }` (other fields are refused). Answers
`{ success, message, user, stats }`: the account as it is now and fresh totals for the cards.

### `PATCH /api/v1/admin/users/:id/unblock`

No body. Same answer.

### `DELETE /api/v1/admin/users/:id`

No body. Answers `{ success, message, completed, stats }`. `completed: false`: a step failed; it is tried again
automatically, and the address is free once it has finished (**Account deletions** shows it).
`409 CLOSURE_BLOCKED` with `dependencies` while something isn't settled. Audit log: `user.removed`.

All three are limited to `USER_STATUS_RATE_LIMIT` (default 120) per admin per 15 minutes.

Passwords, tokens, two-factor secrets and reset codes are never selected; the block fields are hidden from every
other endpoint (`User.toJSON`).

## Database

`User` gained `lastLoginAt` (set each time a session starts: password, Google, two-factor), `blockedAt`, `blockedBy`,
`blockReason` (hidden by default), and indexes `{ isActive, createdAt }`, `{ lastLoginAt }`, `{ name }`.
New collection `adminauditlogs`.

**Migration:** none to run by hand. On start the server fills `lastLoginAt` for older accounts from the newest session
they have on record (`backfillLastLogins`), once per account; accounts with no session on record show *Never*.
Mongoose builds the new indexes on start.

## Files

Backend: `models/AdminAuditLog.ts`, `services/adminUsers.ts`, `controllers/adminUserController.ts`,
`validators/adminUserValidator.ts`, routes in `routes/adminRoutes.ts`; contract types in `shared/src/adminUser.ts`.
Frontend: `pages/admin/AdminUsersPage.tsx`, `pages/admin/AdminUserDetailsPage.tsx`, `components/admin/UserStatusDialog.tsx`,
`components/admin/UserStatusBadge.tsx`, `api/adminUserApi.ts`, `utils/adminUsers.ts`, `styles/users.css`.
Tests: `backend/test/adminUsers.test.ts`, plus `contracts.test.ts`.
