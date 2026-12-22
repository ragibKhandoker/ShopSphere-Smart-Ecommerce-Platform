# Email service

ShopSphere sends email over SMTP with Nodemailer. Gmail, Brevo, Mailgun, SES or any other SMTP server works.

## What is sent

| Email | When | Template |
| --- | --- | --- |
| Sign-up code, email confirmation code, password reset code, [two-step sign-in](TWO_FACTOR.md) code | Right when it is asked for | `views/emails/authEmails.ts` |
| Welcome, with the member's [coupon](COUPONS.md) and a link to the site tour | The account is created (code verified, or first Google sign-in) | `welcome` |
| Welcome to the Seller Community, with the seller tour ([ONBOARDING.md](ONBOARDING.md)) | A new seller's shop is approved the first time | `sellerWelcome` |
| We’ve Received Your Order – Order #… | The order is saved | `orderConfirmation` |
| New order, to each seller in it, with their own items only | The order is saved ([SELLER_ORDERS.md](SELLER_ORDERS.md)) | `newOrder` |
| **Your Order Has Been Confirmed** – Order #… (the whole order: items, prices, subtotal, discount, delivery, total, payment, address) | The seller confirms their part | `packageUpdate` → `confirmedEmail` |
| **Your Order Is On Its Way!** – Order #… (courier, tracking number, expected date and a **Track shipment** button, each only when entered) | The seller ships their part, or an admin the whole order | `packageUpdate` / `orderShipped` → `shippedEmail` |
| **Your Order Has Been Delivered** – Order #… (a **Review your products** button once the products can be reviewed: delivered, paid, from a store) | Delivered | `packageUpdate` / `orderStatus` → `deliveredEmail` |
| **Your Order Has Been Cancelled** – Order #… (date, reason, payment, total, refund status: pending, on its way, refunded or delayed, never made up) | Cancelled, or a cancellation request accepted. A request that was only sent is not a cancellation: no such email | `cancellation`, `packageUpdate` / `orderStatus` → `cancelledEmail` |
| Request sent or declined, refund sent | Right after it happened, to the customer and the sellers concerned ([CANCELLATIONS.md](CANCELLATIONS.md)) | `cancellation` |
| The other steps of one seller's part (processing, packed, out for delivery, delivery failed) | The seller, or an admin for that part only ([SELLER_ORDERS.md](SELLER_ORDERS.md)) | `packageUpdate` |
| Payment receipt | The server records the payment: for cash on delivery, when an admin marks the order delivered or confirms the payment | `paymentConfirmation` |
| Security alert | Password changed, reset or added; email changed (sent to the **old** address); Google sign-in linked; two-step sign-in turned on or off; [sign-in paused](ACCOUNT_LOCKOUT.md) after wrong passwords (once a day at most); sign-in from a [new device](DEVICES.md) | `securityAlert` |
| **Good News! Your Product Is Back in Stock** (photo, name and a **Shop Now** button) | A product somebody asked about can be bought again ([STOCK_NOTIFICATIONS.md](STOCK_NOTIFICATIONS.md)) | `backInStock` |
| **Low Stock Alert: Your Product Needs Restocking** / **Sold Out Alert: Your Product Is Now Out of Stock**, to the seller | The product reaches its low-stock threshold, or 0 ([INVENTORY_ALERTS.md](INVENTORY_ALERTS.md)) | `stockAlert` |
| **Price Drop Alert! Your Cart / Wishlist Product Is Now Cheaper** and **Hurry! Your Saved Product Is Almost Sold Out** | Something in the customer’s cart or wishlist gets cheaper, or reaches its low-stock limit, unless they switched it off ([CUSTOMER_ALERTS.md](CUSTOMER_ALERTS.md)) | `priceDrop`, `savedLowStock` |
| **Your Friend Invited You to ShopSphere!** (the referral link and the friend’s reward) | A customer invites somebody. It goes to an address without an account ([REFERRALS.md](REFERRALS.md)) | `referralInvitation` |
| A notification by email: referrals, reviews, messages, questions, followers, product changes, payments to sellers, offers and system updates | It happens, and the account wants this kind by email | `notice` |

Every email to an account follows its notification settings, at queueing and again right before sending, except the
mandatory ones: [NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md).

Verification and password reset use 6-digit codes, not links. The codes are stored only as hashes, expire,
work once, and are rate limited (see [AUTHENTICATION.md](AUTHENTICATION.md)).

## How it works

```
controller ── change saved ──> services/accountNotifications.ts
                               services/orderNotifications.ts
                                        │ queueEmail({ key, to, template, data })
                                        ▼
                               EmailJob (MongoDB) ──> services/emailService.ts ──> config/mailer.ts ──> SMTP
                                                      views/emails/index.ts (HTML + plain text)
```

- **Requests don't wait for SMTP.** An email is saved as a job and sent in the background. A broken mail server
  never makes an order or a password change fail.
- **No duplicates.** Every job has a unique `key`, such as `order:<id>:shipped`. A second one is ignored.
- **No lost order emails.** An order change and its pending email are saved in the same database write
  (`Order.pendingEmails`). If the server stops right after, the worker queues the email later.
- **Retries.** A failed email is tried again after 1 min, 5 min, 30 min, 2 h and 6 h (6 tries in all), then marked
  `failed`. An address the mail server rejects for good (5xx) is not tried again. Emails older than 48 hours are dropped.
- **"Sent" means accepted by the SMTP server.** If the server crashes between that moment and saving it, the email
  is sent again with the same Message-ID. This is the one case where a duplicate is possible.
- **Codes are sent directly**, never through the queue, so no code is stored. Passwords are never in an email.
- Email contents are removed from the job once it is sent. A failed one keeps them, so an admin can send it
  again. Jobs are deleted after 90 days.
- **What the order API waits for:** saving the order and its pending events. Never SMTP: the e2e test measured
  about 20 ms for placing an order with a mail server attached.
- There is no API endpoint that sends an email to an address of the caller's choice.

### Why MongoDB and not BullMQ + Redis

The queue is the `emailjobs` collection. It already gives what a Redis queue would: jobs survive restarts,
each is claimed in one atomic step (several API servers or workers never send the same one), retries wait
longer each time, failures are kept with their reason, and an admin can send one again. Redis would be a
second database to run, pay for and back up, and the order and its pending email could no longer be saved in
one write: an order could then exist without its email. At this volume (one email per order event) MongoDB is
enough. If it ever isn't, `queueEmail` and `processEmailQueue` are the only places to change.

### The worker

By default the API server sends the emails itself, in the background (`EMAIL_WORKER` unset). To send them in
a process of its own:

```bash
# backend/.env of the API server
EMAIL_WORKER=separate

# a second process, same .env
npm run email:worker          # looks every 5 s (EMAIL_WORKER_POLL_MS), retries failed ones
```

The API server then only queues emails (and still finds events a crash left unqueued). Both stop gracefully
on Ctrl+C or SIGTERM: the email being sent is finished, the rest stay queued.

## The email log (admins)

**Store admin > Email delivery** (`/admin/emails`): every queued email with its type, subject, recipient, order,
status (pending, processing, sent, failed), tries and last attempt; the totals; filters by status and type;
search by order number or address. **Details** shows the mail server's answer and the event it was sent for.
**Send again** is there for a failed email: it is queued again to the same recipient, once, however often it
is clicked. The contents of an email (names, addresses, order lines) never leave the server.

| Method | URL | |
| --- | --- | --- |
| GET | `/api/v1/admin/email-logs` | `status` (all, pending, sending, sent, failed), `type` (order_received, order_confirmed, order_shipped, order_delivered, order_cancelled, order_update, payment_received, refund, cancellation_request, seller_new_order, welcome, security), `search`, `page`, `limit` (20, at most 100) |
| GET | `/api/v1/admin/email-logs/statistics` | `total`, `sent`, `pending`, `sending`, `failed`, `today` (last 24 hours), `byType` |
| GET | `/api/v1/admin/email-logs/:id` | One email, also its `event` |
| POST | `/api/v1/admin/email-logs/:id/retry` | Only a failed one that still has its contents; 409 otherwise. `EMAIL_RETRY_RATE_LIMIT`: 60 per admin per 15 minutes |

Admins only (401 without signing in, 403 for others). Types: `shared/src/email.ts`.

## Settings (`backend/.env`)

| Variable | Meaning |
| --- | --- |
| `EMAIL_HOST` | SMTP server, e.g. `smtp.gmail.com` |
| `EMAIL_PORT` | `587` (STARTTLS) or `465` (TLS) |
| `EMAIL_SECURE` | Optional. `true` for port 465; worked out from the port when unset |
| `EMAIL_USER`, `EMAIL_PASS` | SMTP login |
| `EMAIL_FROM` | Sender, e.g. `"ShopSphere <you@gmail.com>"` |
| `EMAIL_REQUIRE_TLS` | `false` only for a local test server without TLS |
| `CLIENT_URL` | Website address. The first one is used for the buttons in emails. Required in production; locally it falls back to `http://localhost:5173` |
| `SUPPORT_EMAIL`, `SUPPORT_PHONE` | Optional. Contact details in the footer |
| `EMAIL_WORKER` | Optional. `separate`: the API server only queues, `npm run email:worker` sends |
| `EMAIL_WORKER_POLL_MS` | Optional. How often the separate worker looks for due emails, default 5000 |

The names differ from some guides: `EMAIL_HOST/PORT/SECURE/USER/PASS` are the usual `SMTP_*`, `EMAIL_FROM`
holds both the sender's name and address, and `CLIENT_URL` is the site address used in the buttons.

### Gmail

1. Turn on 2-Step Verification: Google Account > Security.
2. Open <https://myaccount.google.com/apppasswords>, create an app password and copy the 16 characters.
3. Set `EMAIL_HOST=smtp.gmail.com`, `EMAIL_PORT=587`, `EMAIL_USER=<your Gmail>`, `EMAIL_PASS=<app password>`,
   `EMAIL_FROM="ShopSphere <your Gmail>"`.
4. Restart the backend. The console shows `SMTP ready`.

Gmail limits how many emails an account can send per day. Use a dedicated email provider for a real store.

## API

No new endpoints. Two existing ones accept more:

**`POST /api/v1/orders`** takes an optional `requestId` (16 to 64 letters, digits, `-` or `_`). Sending the same one again
returns the order that already exists with `200` instead of creating a second one (`201`). The checkout page sends it.

**`PATCH /api/v1/orders/:id/status`** (admin) takes an optional `shipment` with `"status": "shipped"`:

```json
{
  "status": "shipped",
  "shipment": {
    "courier": "RedX",
    "trackingNumber": "RX-123456",
    "trackingUrl": "https://example.com/track/RX-123456",
    "estimatedDelivery": "2027-01-15"
  }
}
```

Every field is optional, and only what is given is shown to the customer. The link must be http(s) and the date
can't be in the past; a problem is reported as `shipment.trackingUrl` and so on. The order then has a `shipment` field.

## Previewing and testing

```bash
cd backend
npm run email:preview                                            # writes every email to backend/email-previews
npm run email:preview -- --send you@example.com                  # really sends the welcome email
npm run email:preview -- --send you@example.com orderConfirmation
npm test                                                         # uses a fake SMTP server: sends nothing
```

## Adding an email

1. Write a function in `views/emails/` that returns `{ subject, html, text }`, using the helpers from `layout.ts`.
   Put everything a person typed through `escapeHtml`.
2. Add it to `EMAIL_TEMPLATES` in `views/emails/index.ts`.
3. Say which setting decides about it in `views/emails/preferences.ts` (`null`: always sent).
4. Call `queueEmail` with a `key` that names the event. One of many at once? Add `bulk: true`: other emails go first.
5. Something has to happen only once it is delivered, or must be checked right before? Add a hook in
   `services/emailHooks.ts`.

**Online payments:** when a payment gateway is added, set `paymentStatus: 'paid'`, `paidAt` and push `'paid'` to
`pendingEmails` only in the gateway's callback after verifying it, then call `queueOrderEmails(order._id)`. The receipt
template already shows a `transactionId` when there is one.

## Emails that failed

**Store admin > Email delivery**, filter **Failed**: the reason is under **Details**, and **Send again** queues it
once more. In the database: `emailjobs` with `{ status: 'failed' }`, the reason in `lastError`.
