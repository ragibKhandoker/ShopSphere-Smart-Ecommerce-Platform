# Email service

ShopSphere sends email over SMTP with Nodemailer. Gmail, Brevo, Mailgun, SES or any other SMTP server works.

## What is sent

| Email | When | Template |
| --- | --- | --- |
| Sign-up code, email confirmation code, password reset code, [two-step sign-in](TWO_FACTOR.md) code | Right when it is asked for | `views/emails/authEmails.ts` |
| Welcome, with the member's [coupon](COUPONS.md) | The account is created (code verified, or first Google sign-in) | `welcome` |
| Order confirmation | The order is saved | `orderConfirmation` |
| New order, to each seller in it, with their own items only | The order is saved ([SELLER_ORDERS.md](SELLER_ORDERS.md)) | `newOrder` |
| Shipped, with courier and tracking if entered | An admin marks the order as shipped | `orderShipped` |
| Delivered | An admin changes the status | `orderStatus` |
| Items or order cancelled, request sent or declined, refund sent | Right after it happened, to the customer and the sellers concerned ([CANCELLATIONS.md](CANCELLATIONS.md)) | `cancellation` |
| One seller's part changed | The seller, or an admin for that part only ([SELLER_ORDERS.md](SELLER_ORDERS.md)) | `packageUpdate` |
| Payment receipt | The server records the payment: for cash on delivery, when an admin marks the order delivered or confirms the payment | `paymentConfirmation` |
| Security alert | Password changed, reset or added; email changed (sent to the **old** address); Google sign-in linked; two-step sign-in turned on or off; [sign-in paused](ACCOUNT_LOCKOUT.md) after wrong passwords (once a day at most); sign-in from a [new device](DEVICES.md) | `securityAlert` |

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
- Email contents are removed from the job after sending. Jobs are deleted after 90 days.
- There is no API endpoint that sends an email to an address of the caller's choice.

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

### Gmail

1. Turn on 2-Step Verification: Google Account > Security.
2. Open <https://myaccount.google.com/apppasswords>, create an app password and copy the 16 characters.
3. Set `EMAIL_HOST=smtp.gmail.com`, `EMAIL_PORT=587`, `EMAIL_USER=<your Gmail>`, `EMAIL_PASS=<app password>`,
   `EMAIL_FROM="ShopSphere <your Gmail>"`.
4. Restart the backend. The console shows `SMTP ready`.

Gmail limits how many emails an account can send per day. Use a dedicated email provider for a real store.

## API

No new endpoints. Two existing ones accept more:

**`POST /api/orders`** takes an optional `requestId` (16 to 64 letters, digits, `-` or `_`). Sending the same one again
returns the order that already exists with `200` instead of creating a second one (`201`). The checkout page sends it.

**`PATCH /api/orders/:id/status`** (admin) takes an optional `shipment` with `"status": "shipped"`:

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
3. Call `queueEmail` with a `key` that names the event.

**Online payments:** when a payment gateway is added, set `paymentStatus: 'paid'`, `paidAt` and push `'paid'` to
`pendingEmails` only in the gateway's callback after verifying it, then call `queueOrderEmails(order._id)`. The receipt
template already shows a `transactionId` when there is one.

## Emails that failed

Look in the `emailjobs` collection: `{ status: 'failed' }` shows the reason in `lastError`.
