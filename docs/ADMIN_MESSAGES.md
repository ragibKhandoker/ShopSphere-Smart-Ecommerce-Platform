# Admin Messages

Admins write to users from **Store admin → Admin messages** (`/admin/messages`). One message can go out as an in-app
notification, an email, or both. It can go to everyone, a role, a group, or accounts picked one by one, either now or
at a set time. Each recipient's delivery is recorded per channel, and failed deliveries can be retried. Everybody's
notification settings are respected.

Admin Messages replaced the earlier *Announcements*. Old announcements stay in the history, marked as such, with their
counts. `/admin/announcements` redirects here.

## Using it

1. **New message.** Fill in:
   - title (the notification's heading);
   - category;
   - the message;
   - optionally a button: text plus a link, either a page of this site or an `https://` address.

   The message supports `**bold**`, `*italic*`, lines starting with `- ` for a list, and `[text](/page)` for a link.
   HTML is removed when the message is saved. Everything else is shown as text and never runs.
2. **Channels.** Choose in-app, email, or both. Email can have its own subject; when left empty, the title is used.
3. **Recipients.** Choose one:
   - **Everyone:** customers and sellers.
   - **By role:** customers, sellers and/or admins.
   - **A group:**
     - active customers (signed in or seen in the last 30 days);
     - inactive customers;
     - customers with or without orders;
     - recent buyers (an order in the last 30 days, not cancelled);
     - approved sellers.
   - **Selected accounts:** search by name, email or id, up to 500.

   The *Who gets it* panel counts on the server, exactly as sending will:
   - accounts in the audience;
   - how many each channel reaches;
   - how many switched it off;
   - how many have no confirmed email;
   - how many picked accounts are blocked or closed.
4. **Preview.** Tabs show the notification, the email, and the recipient's message page.
5. **Save draft**, **Schedule** (a time in Bangladesh time), or **Send now**.
   - Both Schedule and Send now open a summary to confirm.
   - From 500 recipients up, there is also a checkbox: *I understand this goes to N accounts*.
6. **Details** (`/admin/messages/:id`) show:
   - status and recipients;
   - per channel: sent, skipped, failed, and emails still in the queue;
   - the message itself;
   - a deliveries table (recipient, masked email, channel, status, reason, attempts, last attempt), filterable by
     channel and status.

   Its actions:
   - **Edit**, for a draft, a scheduled message, or a cancelled message (which becomes a draft again);
   - **Cancel schedule**;
   - **Retry N failed**;
   - **Delete** (drafts and cancelled messages only).

   While sending, the page refreshes itself.

The list (`/admin/messages`) has:
- overview cards: messages sent, in-app delivered, emails accepted, emails in the queue, failed deliveries, scheduled;
- status tabs with counts;
- search by title or subject;
- a created-date range;
- pagination.

Recipients get the notification in the bell and their history (type *Promotion* for promotional and discount
messages, otherwise *System update*). It opens `/messages/<id>` with the whole message and its button, and opening it
marks the notification read. The email links to the same page. Only an account the message was sent to can open it;
anyone else gets "not available" (404).

## Statuses

| Status | Meaning |
| --- | --- |
| `draft` | Saved, not sent. Editable, deletable. |
| `scheduled` | Waits for `scheduledAt`. Editable (stays scheduled); can be cancelled or sent now. |
| `sending` | The server is sending it in batches. Nothing can change. |
| `sent` | Done, nothing failed. Emails may still be in the queue. |
| `partially_failed` | Some deliveries failed, others went through. |
| `failed` | Every delivery that was tried failed. |
| `cancelled` | A scheduled message that was cancelled. Never sent; editable (back to draft) or deletable. |

Deliveries per channel go through these statuses:

| Delivery status | Meaning |
| --- | --- |
| `pending` | Being worked on. |
| `queued` | The email is in the email queue (`services/emailService.ts`). |
| `sent` | The in-app notification was saved, or the email was **accepted by the mail server**. Nobody can know whether an email reached the inbox, and the page says so. |
| `skipped` | Not sent on purpose. The reason is one of: switched off in their settings (`opted_out`), no confirmed email (`no_verified_email`), or account blocked or closed while the email waited (`account_closed`). |
| `failed` | The notification couldn't be saved (`not_saved`), the email couldn't be queued (`not_queued`), or the mail server refused it after the queue's retries (`email_failed`, with the server's answer, addresses masked). |

## Which setting decides

| Category | Setting |
| --- | --- |
| Promotional offer, Discount / coupon | `promotionalOffers` (off by default) |
| Order update | `orderUpdates` |
| Payment update | `paymentUpdates` |
| Security notice | `securityAlerts` |
| General, Product update, System maintenance, Important notice | `accountUpdates` |

Each channel is checked separately ([NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md)). Email settings are
asked again right before each email is sent. Someone who switched off emails after the message was queued doesn't
get it, and the delivery becomes `skipped`. Promotional emails have an *Unsubscribe from offers* link to the settings.

Who can receive messages at all: active accounts (`isActive` not false) that aren't closed or waiting to be deleted.
Admins are only reached when the *Admins* role is chosen.

## How sending works

`backend/src/services/adminMessages.ts`:

- **Send now** sets the status to `sending`, with a lock that has already expired, and starts the dispatcher in the
  background. The request answers `202` at once.
- **The scheduler** runs every `MESSAGE_SCHEDULER_INTERVAL_SECONDS` (started by `server.js`). It **claims** the next
  message that is either `scheduled` and due, or `sending` with an expired lock. The claim is one atomic
  `findOneAndUpdate` that sets `lockedUntil`. Two servers never send the same message, and a scheduled message is
  sent exactly once.
- **Batches.** Accounts are read in `_id` order, `MESSAGE_BATCH_SIZE` at a time, after a `cursor`. For each batch:
  1. A `MessageDelivery` is upserted per account and channel. It is unique on (message, user, channel).
  2. Only deliveries still `pending` are worked on.
  3. In-app: settings, then `notifyMany` with key `adminmsg:<id>`. The notification is unique per account.
  4. Email: confirmed address, then settings, then `queued`, then `queueEmail` with key `adminmsg:<id>:<user>`,
     template `adminMessage`, as a bulk email.
  5. The counters (`stats.*`), the cursor and the lock are saved together after each batch.

  A server that stops halfway loses its lock. The next round goes on from the cursor, and a batch done twice sends
  nothing twice.
- **Email outcomes** come back through the email queue's hooks (`services/emailHooks.ts`, `adminMessage`):
  - `sent` moves the delivery from queued to sent;
  - `failed` moves it from queued to failed, with the reason;
  - unwanted, or account closed, moves it from queued to skipped.

  Every move is one conditional update, so a hook called twice moves the delivery once.
- **Status.** When sending ends, and after every later move, `settleStatus` sets `sent`, `partially_failed` or `failed`
  from the counters in one atomic update. Emails waiting in the queue count as getting through.
- **Retry failed.** Failed deliveries are claimed in one update (failed → pending, with a retry token), so pressing
  twice, or two admins at once, retries each one once. Deliveries that were sent or skipped are never touched. For
  each claimed delivery:
  - In-app goes through `notifyMany` again.
  - For email:
    - if the queue's failed job still has its content, it is put back in the queue (`retryEmailJob`);
    - otherwise a new job is created;
    - settings and confirmed address are checked again first.
  - Blocked or closed accounts become skipped.

## Data

- **`AdminMessage`**, collection `announcements`, so old announcements stay readable:
  - fields: `title`, `subject`, `content`, `category`, `channels {inApp, email}`,
    `audience {type, roles, segment, users}`, `cta {label, link}`, `status`, `scheduledAt`, `startedAt`, `sentAt`,
    `createdBy`, `updatedBy`, `lockedUntil`, `cursor`, and
    `stats {recipients, inApp {sent, skipped, failed}, email {queued, sent, skipped, failed}}`;
  - indexes on `{status, scheduledAt}`, `{status, lockedUntil}`, `{status, createdAt}` and `createdAt`;
  - an announcement has no `status`, and keeps `message`, `link`, `sentBy`, `recipients`, `emails`.
- **`MessageDelivery`**:
  - fields: `message`, `user`, `channel`, `status`, `reason`, `error` (≤300), `attempts`, `lastAttemptAt`, `sentAt`,
    `retry`;
  - unique on `{message, user, channel}`; also indexed on `{message, channel, status, _id}` and `{user, message}`.
- **Notifications** use key `adminmsg:<id>` and link to `/messages/<id>`. **Email jobs** use key
  `adminmsg:<id>:<user>`; their attempts and last attempt show in the deliveries table.

## API

Admins only under `/api/v1/admin/messages`; the role is checked on every call.

| Method | Path | |
| --- | --- | --- |
| GET | `/api/v1/admin/messages?status=&q=&from=&to=&page=&limit=` | List, newest first: `messages`, `counts` per status, `overview`, paging. `status=sent` includes old announcements. |
| POST | `/api/v1/admin/messages` | Save a draft: `{ title, subject?, content, category, channels: {inApp, email}, audience: {type, roles?, segment?, userIds?}, cta? }`. Returns `201`. |
| GET | `/api/v1/admin/messages/:id` | One message, with `selectedUsers`. |
| PATCH | `/api/v1/admin/messages/:id` | Same body. Only for draft, scheduled or cancelled messages; otherwise `409 MESSAGE_LOCKED`. |
| DELETE | `/api/v1/admin/messages/:id` | Drafts and cancelled messages only. |
| POST | `/api/v1/admin/messages/preview-recipients` | `{ audience, channels, category }` → `preview {eligible, inApp {reach, optedOut}, email {reach, optedOut, noVerifiedEmail}, excluded, preference}`. |
| GET | `/api/v1/admin/messages/recipients?q=` | Up to 10 active accounts by name, email or id (2+ characters). |
| POST | `/api/v1/admin/messages/:id/send` | `{ confirm: true }`. Otherwise `400 MESSAGE_CONFIRM_REQUIRED`; nobody reachable gives `422 MESSAGE_NO_RECIPIENTS`. Returns `202`; sending continues in the background. |
| POST | `/api/v1/admin/messages/:id/schedule` | `{ confirm: true, scheduledAt }`: an ISO time with offset, at least 30 seconds ahead. |
| POST | `/api/v1/admin/messages/:id/cancel` | Scheduled messages only. |
| POST | `/api/v1/admin/messages/:id/retry-failed` | Failed deliveries only → `retried {inApp, email}`. |
| GET | `/api/v1/admin/messages/:id/deliveries?channel=&status=&page=&limit=` | Delivery rows; emails are masked. |
| GET | `/api/v1/messages/:id` | Signed-in recipient: their copy (`title`, `content`, `category`, `cta`, `receivedAt`, `notificationId`, `isRead`). Not sent to them: `404 MESSAGE_NOT_FOUND`. |
| PATCH | `/api/v1/messages/:id/read` | Marks its notification read → `unread`. |

Every create, edit, delete, schedule, cancel, send and retry is written to the audit log as `message.created`,
`message.updated`, `message.deleted`, `message.scheduled`, `message.cancelled`, `message.sent` or `message.retried`
(category business, resource `message`).

## Settings

| Variable | Default | |
| --- | --- | --- |
| `MESSAGE_SCHEDULER_INTERVAL_SECONDS` | 15 | Seconds between scheduler rounds (5–3600). |
| `MESSAGE_SCHEDULER` | on | `off` stops this server's scheduler, for example when another instance runs it. Send now still works. |
| `MESSAGE_BATCH_SIZE` | 300 | Accounts per batch (1–1000). |
| `MESSAGE_SEND_RATE_LIMIT` | 20 | Send now, schedule and retry, per admin per hour. |
| `MESSAGE_WRITE_RATE_LIMIT` | 120 | Save, delete and cancel, per admin per 15 minutes. |
| `MESSAGE_PREVIEW_RATE_LIMIT` | 300 | Recipient counts and account searches, per admin per 15 minutes. |

Emails use the existing email settings and queue ([EMAIL.md](EMAIL.md)). With `EMAIL_WORKER=separate`, the email
worker sends them, and its hooks update the deliveries just the same.

## Security

- Admin routes require an admin access token. A recipient's route only answers for accounts that have a delivery.
- Validation:
  - Zod, strict objects;
  - titles without markup;
  - HTML removed from the content;
  - links only to a site page or `https://` (no `javascript:`, `data:` or `//`);
  - at most 500 picked accounts and 5000 characters.
- Rendering never uses HTML from the message. The page builds React elements
  (`frontend/src/components/messages/MessageContent.tsx`), and the email escapes every piece of text
  (`backend/src/utils/messageFormat.ts`).
- Rate limits are listed above. Sending needs `confirm: true`. Emails are masked in the deliveries table, and mail
  server answers are stored with the address masked.

## Limitations

- No attachments or images in the message.
- Segments are worked out when sending starts. Accounts that join the audience after their batch was done don't get it.
- A message that is being sent can't be stopped halfway.
- The email's content stays in its queue job until it is sent, or until a failed job is retried. It is removed once sent.
- Old announcements have no per-recipient records, so their *Deliveries* table is empty and they can't be retried.
- Opening a message from a promotional email requires signing in with the account it was sent to.

## Tests

- `backend/test/adminMessages.test.ts` (22 tests):
  - drafts and validation;
  - admin-only access;
  - audiences and segments;
  - the recipient preview;
  - send once only, also with two requests at the same time;
  - taking over a stopped send;
  - settings per channel;
  - email content and escaping;
  - partially failed and failed;
  - retry of failed only, idempotent, respecting changed settings;
  - scheduling and cancelling;
  - the recipient's copy and read state;
  - list filters with old announcements;
  - the audit log.
- Also: `notifications.test.ts`, `notificationPreferences.test.ts`, `contracts.test.ts`, `validation.test.ts`.
