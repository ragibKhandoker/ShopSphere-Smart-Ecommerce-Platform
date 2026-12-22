# Notification settings

Every customer and seller chooses, for each kind of news, whether it comes **in the app** (the bell and the notifications
page), **by email**, both or not at all. The two never affect each other: with in-app off and email on there is only the
email, and nothing in the notification history.

Page: **Account → Notification settings** (`/settings/notifications`). The old `/account/alert-preferences` leads there.
Every switch is saved at once; if the server refuses, it goes back. *Enable all* and *Disable all* work on one channel.

## The categories

| Key | Covers | In-app | Email |
| --- | --- | --- | --- |
| `orderUpdates` | The customer's orders: placed, each step, cancelled, cancellation requests | on | on |
| `paymentUpdates` | Payments received, refunds | on | on |
| `priceDropAlerts` | Something in the cart or wishlist got cheaper | on | on |
| `backInStockAlerts` | A product they asked about is back | on | on |
| `wishlistUpdates` | Something in the cart or wishlist is almost sold out | on | off |
| `messages` (customers only) | Chat messages from shops, answers to product questions | on | off |
| `promotionalOffers` | Offers an admin sends | **off** | **off** |
| `referralUpdates` | A friend joined, referral coupons earned or about to expire ([REFERRALS.md](REFERRALS.md)) | on | on |
| `securityAlerts` | New device, two-step sign-in switched on. See below | on | on |
| `accountUpdates` | Welcome, profile changes, system updates | on | on |
| `sellerOrders` | New orders, cancellations, cancellation requests | on | on |
| `sellerInventory` | Low stock, sold out | on | on |
| `sellerProducts` | An admin approved, changed, hid or deleted a product | on | on |
| `sellerCustomers` | Messages, questions, reviews, ratings, followers | on | off |
| `sellerSales` | A customer's payment arrived | on | off |

Sellers have both groups, because they shop with the same account. Admins have no settings: their notifications are work.

### Always delivered

- Password changed, reset or added; email address changed; Google sign-in added; two-step sign-in switched off; paused
  sign-ins. The page says so under *Security alerts*. The list is `OPTIONAL_SECURITY_EVENTS` (everything not in it is
  mandatory) in `views/emails/accountEmails.ts`.
- Verification, reset and sign-in codes (they don't go through the queue at all).
- Data exports, closing the account, and whether a shop may sell.

*Disable all* leaves `securityAlerts` on; its own switch still works.

## How it decides

```
something happens ──> notify() / notifyMany() ── wants in-app? ──> Notification + live push
                 └──> queueEmail() ───────────── wants email? ───> EmailJob ── still wants it? ──> sent
```

1. The notice or the email says which category it belongs to: `views/notifications/preferences.ts` and
   `views/emails/preferences.ts`. `null` means always. A notice for another reader than usual names its own (`preference`).
2. `services/notificationPreferences.ts` answers from the database. Callers don't have to check anything.
3. The queue asks again right before sending, so switching an email off also stops one that is already waiting.

Switched off counts as *done*: nothing is tried again. If the settings can't be read, nothing is delivered and the caller
tries again later; an opt-out is never ignored on a guess. A mail server that is down doesn't touch the in-app side.

News without an email of its own (reviews, messages, product changes, payments to sellers) uses `tell()` in
`services/noticeDelivery.ts`: the same text as a notification and, if wanted, as the `notice` email.

**Back in stock** with email off: told in the app, and the request is closed. With both off the request keeps waiting for
the next restock, and the answer to *Notify me* has `alertsOff: true`, so the page can say it.

**Admin messages** (`/admin/messages`, [ADMIN_MESSAGES.md](ADMIN_MESSAGES.md)): a promotional or discount message
reaches only accounts that switched on `promotionalOffers` for that channel (emails at a confirmed address, with a link
to these settings). Order, payment and security messages follow `orderUpdates`, `paymentUpdates` and `securityAlerts`;
the others follow `accountUpdates`. Whoever is left out is recorded as skipped, with the reason.

## Data

`notificationpreferences`, one document per account (`userId` is unique), made at the first change:

```js
{ userId, preferences: { orderUpdates: { email: false } }, createdAt, updatedAt }
```

Only what somebody chose is stored; the rest comes from the defaults in `models/NotificationPreference.ts`. So old accounts
need no migration, and a new category works at once. What somebody had set on the old *Alert preferences* page
(`User.notificationPreferences`) still counts for `priceDropAlerts` and `wishlistUpdates` until they choose again.

It is part of the data export, and deleted with the account.

## API

Both need a signed-in user, and only ever touch that user's settings.

| | |
| --- | --- |
| `GET /api/v1/notifications/preferences` | `{ success, preferences }`: every category of the account's role |
| `PATCH /api/v1/notifications/preferences` | Only what is sent changes. Answers `{ success, message, preferences }` with all of them |

```json
{ "orderUpdates": { "inApp": true, "email": false } }
```

`400 VALIDATION_ERROR` for an unknown category or channel, anything but `true` or `false`, an empty body, or a seller
category from a customer. `NOTIFICATION_PREFERENCES_RATE_LIMIT`: 120 changes per account per 15 minutes.

## Adding a category

1. `NotificationPreferenceCategory` in `shared/src/notificationPreference.ts`
2. roles and defaults in `models/NotificationPreference.ts`
3. which notices and emails belong to it (the two `preferences.ts` files; TypeScript asks for new types)
4. its name and text in `frontend/src/utils/notificationSettings.ts`

## Not there

- Failed or pending payments: the shop takes cash on delivery, so neither happens.
- Performance summaries for sellers, and news about order steps the seller makes themselves.

Tests: `backend/test/notificationPreferences.test.ts`.
