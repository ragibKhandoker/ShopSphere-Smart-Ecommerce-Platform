# Account data download and account closing

Signed-in users can download a copy of their data and close their account from
**Account → Privacy & data** (`/account/privacy`). Admins follow closed accounts and their deletion at
**Store admin → Account deletions** (`/admin/account-deletions`).

| Layer | Files |
| --- | --- |
| Contract | `shared/src/accountData.ts`; error codes in `shared/src/error.ts` |
| Models | `backend/src/models/DataExport.ts`, `backend/src/models/AccountDeletion.ts`; `deletionScheduledAt` and `deletedAt` on `User` |
| Services | `services/accountData.ts` (what goes in the file), `services/dataExports.ts`, `services/accountClosure.ts`, `services/accountJobs.ts` |
| Controllers | `accountDataController.ts`, `accountClosureController.ts`, `adminAccountDeletionController.ts` |
| Routes | `routes/accountRoutes.ts` (`/api/v1/account`), `routes/adminRoutes.ts` (`/api/v1/admin/account-deletions`) |
| Validators | `validators/accountDataValidator.ts` |
| Views | `views/emails/privacyEmails.ts` (7 emails), `dataExportNotice` in `views/notifications/index.ts` |
| Utils | `utils/zip.ts` (ZIP writer, no dependency), `utils/csv.ts` (CSV safe against spreadsheet formulas) |
| Frontend | `pages/account/PrivacyDataPage.tsx`, `components/account/DataExportPanel.tsx`, `components/account/CloseAccountDialog.tsx`, `pages/RestoreAccountPage.tsx`, `pages/admin/AdminAccountDeletionsPage.tsx`, `api/accountDataApi.ts` |
| Tests | `backend/test/accountData.test.ts` |

## Data download

1. The user picks a format and asks: `POST /api/v1/account/data-export { format }` → `202`, status `pending`.
2. The file is made in the background (started at once, and picked up by the job if the server restarts):
   `pending → processing → completed` (or `failed`). The user gets a notification and an email.
3. The file is fetched with the session: `GET /api/v1/account/data-export/download/:exportId`. It has no
   public address, is never cached (`Cache-Control: no-store`) and is served only to its owner.
4. After `DATA_EXPORT_TTL_HOURS` (48) the job deletes the file; the row stays in the history as `expired`.
   History rows delete themselves after 90 days (TTL index).

| Format | File |
| --- | --- |
| `json` | `shopsphere-account-data-YYYY-MM-DD.json` |
| `csv` | ZIP: `README.txt` and one CSV per kind of data (UTF-8 with BOM, CRLF) |
| `zip` | ZIP: `README.txt`, `account-data.json` and `csv/*.csv` |

**What it contains:** only data that exists for the account. That covers:

- profile and addresses
- orders (with packages, tracking and cancellations)
- payments and refunds
- cart, wishlist, recent searches, followed shops and back-in-stock requests
- reviews and messages with shops
- notifications and coupons
- referrals: the addresses the account invited, and what became of each
- two-step sign-in and devices
- the devices that get [push notifications](PUSH_NOTIFICATIONS.md) (name, platform, dates; never the push token)
- notification settings, the newsletter, closure requests and progress in the [guides](HOW_IT_WORKS.md) and the [site tour](ONBOARDING.md)
- for sellers: the shop and its products

`exportInfo.notIncluded` says what is deliberately left out, and why:

- passwords, tokens and security codes
- card data (orders are cash on delivery)
- cookie choices (anonymous)

**Limits:**

- One export at a time: `409 EXPORT_IN_PROGRESS`.
- `DATA_EXPORT_DAILY_LIMIT` per 24 hours: `429 EXPORT_LIMIT` with `retryAfter`.
- Files above 15 MB fail with `EXPORT_TOO_LARGE`, because they are stored in one MongoDB document.
- At most 5,000 rows per kind of data; `exportInfo.truncated` names any kind that was cut.

## Closing an account

The closing dialog has four steps. The server checks every one of them again.

1. **What happens:** what is deleted, what is kept and why, and the date. The user can give an optional reason.
2. **Checks** (`GET /api/v1/account/closure/dependencies`). Any of these blocks closing (`409 CLOSURE_BLOCKED`
   with `dependencies`):
   - orders not delivered yet
   - refunds in progress
   - delivered orders not paid
   - open cancellation requests
   - a seller's undelivered shop orders
   - admin accounts

   Nothing is ever cancelled for the user. Finished orders don't block.
3. **Verify:**
   - Accounts with a password enter it.
   - Accounts with two-step sign-in, or without a password (Google), also confirm a code from
     `POST /api/v1/account/closure/code`. It uses the two-step code service, purpose `close`.
4. **Confirm:** type `DELETE MY ACCOUNT` and tick the box: `POST /api/v1/account/closure/request`.

**After the request:**

- The account gets `deletionScheduledAt = now + ACCOUNT_DELETION_GRACE_DAYS`.
- Every session is revoked (`account_closed`). Any token still in use is refused with
  `401 ACCOUNT_PENDING_DELETION`.
- A seller's products on sale go to draft, and the shop page is hidden.
- The "closure requested" email is queued.

**Cancelling during the grace period:**

- A sign-in to the account (password, Google, or the two-step code) is refused with
  `403 ACCOUNT_PENDING_DELETION`. The refusal carries `pendingDeletion.restoreToken`, which works once
  for 15 minutes. It is only handed out after the identity was proven.
- `/restore-account` offers "Keep my account": `POST /api/v1/account/closure/cancel { restoreToken }`.
  This clears the date, restores the seller's products, sends an email, and records the event on the
  request. The user then signs in normally.
- Once the deletion has started, no token is given and nothing can be restored.

## Deletion job

`services/accountJobs.ts` runs every `ACCOUNT_JOBS_INTERVAL_SECONDS` (60) from `server.js`. Each run:

1. Expires download files.
2. Makes waiting downloads.
3. Sends reminder emails `ACCOUNT_DELETION_REMINDER_DAYS` (7) before the deletion.
4. Deletes accounts whose grace period is over.

Every piece of work is claimed in MongoDB with a lock, so several servers can run the job. A server that
stops mid-way is taken over after 10 minutes.

The deletion runs these steps in order. Each step is recorded on the request and never runs twice:

| Step | What happens |
| --- | --- |
| `sessions` | refresh tokens, devices and [push notification devices](PUSH_NOTIFICATIONS.md) deleted |
| `security` | two-step codes, password resets, email verifications, unfinished sign-ups deleted |
| `shopping` | wishlist, recent searches, followed shops, back-in-stock requests, progress in the guides and the site tour, unused personal coupons, newsletter subscription deleted; open [referrals](REFERRALS.md) ended and the addresses removed from all of them; assistant conversations deleted, and [flags](FLAGGED_CHATS.md) on them stripped of the person, the messages and the notes |
| `reviews` | the user's reviews deleted one by one, so product ratings are recalculated |
| `messages` | open conversations closed; the shop keeps its messages, shown from "Deleted user"; [contact form](LEGAL_PAGES.md) messages deleted |
| `notifications` | deleted |
| `exports` | download history and files deleted |
| `store` | sellers: products archived (orders show them), logo and banner files deleted, followers and visit counts deleted |
| `orders` | kept for accounting and the sellers; phone number replaced with "Removed", the free-text note removed |
| `emails` | the account's email history deleted |
| `profile` | photo deleted; the account becomes "Deleted user", `deleted-<id>@deleted.invalid`, with no password, Google link, phone, birthday or addresses; `isActive: false`, `deletedAt` set |

When a step fails, the request becomes `failed` with a safe code such as `STEP_REVIEWS_FAILED`. It is tried
again by itself after 5, 10 and 15 minutes (3 attempts). After that it waits for an admin. A retry
continues from the failed step. The "account deleted" email goes to the old address only after every
step is done.

Deleted accounts don't appear in the admin user list, the user statistics or the dashboard's customer count.

## Admin

The page shows:

- cards: all requests, in grace period, deleted (and failed), cancelled
- tabs by status, and search by request id or account reference (the last 8 characters of the account id)
- the details: each step and the history

A failed deletion can be retried; the admin's name is recorded on the request. The page shows no names or
addresses, and it cannot restore deleted data.

## API

| Method and path | Who | Answer |
| --- | --- | --- |
| `POST /api/v1/account/data-export` `{ format }` | signed in | `202 { export, message }` |
| `GET /api/v1/account/data-export/status` | signed in | `{ export \| null, limits }` |
| `GET /api/v1/account/data-export/history` | signed in | `{ exports }` (last 20) |
| `GET /api/v1/account/data-export/download/:exportId` | owner | the file; `404` other or unknown, `409 EXPORT_NOT_READY`, `410 EXPORT_EXPIRED` |
| `GET /api/v1/account/closure/dependencies` | signed in | `ClosureCheck` |
| `POST /api/v1/account/closure/code` | signed in | `{ data: { challenge } }` |
| `POST /api/v1/account/closure/request` | signed in | `201 { closure }`; `409 CLOSURE_BLOCKED`, `409 CLOSURE_PENDING`, `400 VALIDATION_ERROR`, `OTP_*` |
| `GET /api/v1/account/closure/status` | signed in | `{ closure \| null, graceDays }` |
| `POST /api/v1/account/closure/cancel` `{ restoreToken }` | public, IP limited | `{ message, email }`; `400 RESTORE_TOKEN_INVALID` |
| `GET /api/v1/admin/account-deletions?status=&search=&sortOrder=&page=&limit=` | admin | `{ requests, total, page, pages }` |
| `GET /api/v1/admin/account-deletions/stats` | admin | `{ stats }` |
| `GET /api/v1/admin/account-deletions/:id` | admin | `{ request }` with steps and events |
| `POST /api/v1/admin/account-deletions/:id/retry` | admin | `{ message, request }`; `409 DELETION_NOT_RETRYABLE` |

## Emails

All emails are queued in the email outbox (`docs/EMAIL.md`), deduplicated by key.

| Email | Template | When |
| --- | --- | --- |
| Data download requested | `dataExportRequested` | on request |
| Data download ready | `dataExportReady` | file made, with the expiry |
| Data download failed | `dataExportFailed` | making it failed |
| Account closure confirmation | `closureRequested` | on closing, with the deletion date |
| Deletion reminder | `closureReminder` | `ACCOUNT_DELETION_REMINDER_DAYS` before |
| Account deleted | `closureCompleted` | after the last step, to the old address |
| Account restored | `closureCancelled` | after "Keep my account" |

The code that confirms closing is sent directly, never queued, like every other code.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACCOUNT_DELETION_GRACE_DAYS` | 30 | days before deletion (0: at the next run) |
| `ACCOUNT_DELETION_REMINDER_DAYS` | 7 | reminder email before deletion (0: none) |
| `DATA_EXPORT_TTL_HOURS` | 48 | how long a file can be downloaded |
| `DATA_EXPORT_DAILY_LIMIT` | 3 | downloads per account per 24 hours |
| `ACCOUNT_JOBS_INTERVAL_SECONDS` | 60 | how often the job runs |
| `DATA_EXPORT_RATE_LIMIT` | 30 / hour | download requests and fetches per account |
| `ACCOUNT_CLOSURE_RATE_LIMIT` | 10 / 15 min | closing code and attempts per account |
| `ACCOUNT_RESTORE_RATE_LIMIT` | 10 / 15 min | cancel attempts per IP |
| `DELETION_RETRY_RATE_LIMIT` | 30 / 15 min | retries per admin |

## Limitations

- Download files live in MongoDB, so a single export is capped at 15 MB. That is plenty for an account's
  own data, but very large shops would need object storage.
- Product photos of an archived seller's products stay, because past orders show them.
- Messages the user sent stay with the shop they were sent to, shown from "Deleted user".
- Name and delivery address stay on orders (invoices, tax, seller records); the phone number does not.
- Emails already delivered to a mailbox, and server logs, are outside the app's reach.
