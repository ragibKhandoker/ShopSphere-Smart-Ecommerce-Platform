# Back-in-stock notifications

A sold-out product shows **Notify Me When Available** in the place of **Add to cart**. The customer gets one email as
soon as the product can be bought again. It works with and without an account.

## For the customer

- The button is on the product page and on product cards (shop, search, homepage, wishlist, flash sales), only while
  the stock is 0. Coming-soon and discontinued products don't have it.
- Signed in: the dialog shows the account's address, one press on **Subscribe** is enough. Guests type their email;
  no account is made.
- `/account/stock-notifications` lists the customer's own requests: **Waiting for Stock** (can be cancelled),
  **Notified** or **Cancelled**. If the product is sold out again, they can ask again from there.
- A signed-in customer also gets an in-app notification.

## How a restock is noticed

```
stock change ──> was it unavailable before, and can it be bought now?
                   │ yes
                   v
             announceRestock(product)          in the background: the request has already been answered
                   │  everyone `pending` for it
                   v
             email queue (EmailJob)            key back-in-stock:<subscription>:<round>, unique
                   │  retries after 1 min, 5 min, 30 min, 2 h, 6 h
          ┌────────┴─────────┐
      delivered           given up
          v                  v
     `notified`     still `pending`, reason in lastError; the next restock tries again
```

"Can be bought" means: stock above 0, published, and available. So 0 → 10 sends emails, 5 → 20 and 0 → 0 don't, and a
draft that gets stock sends them when it is published.

| Stock changes in | How it is noticed |
| --- | --- |
| Product form of admins and sellers (`PUT /api/v1/products/:id`) | At once |
| A cancelled order gives its items back (customer, seller or admin) | At once, after the transaction is saved |
| Anything else: a seller approved again, a change made in the database, a crash in between | `sweepRestocks()`, every 30 seconds in the API server |

**Adding another place that changes stock?** Call `void announceRestock([productId])` after saving it, when the stock
was 0 before. If it is forgotten, the sweep still finds the product.

### No email twice

- One `pending` subscription per product and address: a partial unique index, so two clicks at once make one.
- The email's key is unique. Two updates, two servers or a repeated sweep queue the same email once.
- `notified` is final. When the product sells out again, only people who ask again are told next time.

### Switched off

An account without *Back-in-stock* emails is told in the app only, which closes the request. With both off it keeps waiting
for the next restock, and subscribing answers `alertsOff: true` ([NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md)).

### Right before sending

The queue asks `services/emailHooks.ts` whether the email is still needed. It is dropped when the customer cancelled,
and when the product sold out again in the meantime: the subscription then waits for the next restock. Other emails
(orders, sign-in alerts) go before these, so a popular restock doesn't hold them up.

## Data

`stocknotifications`:

| Field | |
| --- | --- |
| `user` | The account, or `null` for a guest |
| `product`, `productTitle`, `productImage` | The last two are kept for when the product is deleted |
| `email` | Lower case. Emails go to the account's current address when there is an account |
| `status` | `pending`, `notified`, `cancelled` |
| `notifiedAt` | When the email was delivered to the mail server |
| `round`, `queuedAt`, `failedAt`, `lastError` | The delivery |
| `closedAt` | When it was notified or cancelled. Deleted 180 days later (TTL index) |
| `createdAt`, `updatedAt` | |

The collection and its indexes are made when the server starts: there is no migration to run. `emailjobs` has a new
optional field, `bulk`, with an index.

When a product is deleted, its waiting subscriptions are cancelled. When an account is deleted, its subscriptions are
deleted with it; they are also part of the account's data download.

## API

| Method | Endpoint | Notes |
| --- | --- | --- |
| POST | `/api/v1/stock-notifications/subscribe` | Everyone. Body `{ productId, email }`. Signed in, `email` is ignored: the account's address is used. 201 when added, 200 when a signed-in customer was on the list already |
| GET | `/api/v1/stock-notifications/my-subscriptions` | 🔒 Own subscriptions, newest first. `page`, `limit` (10, at most 50) |
| DELETE | `/api/v1/stock-notifications/:id` | 🔒 Cancels an own one that is still waiting |

| Error code | Status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | No email, or not a valid one (`errors.email`) |
| `INVALID_PRODUCT_ID` | 400 | Not a product id |
| `PRODUCT_NOT_FOUND` | 404 | The product doesn't exist or isn't on sale |
| `PRODUCT_IN_STOCK` | 409 | Nothing to wait for |
| `PRODUCT_UNAVAILABLE` | 409 | Coming soon or discontinued |
| `STOCK_NOTIFICATION_LIMIT` | 409 | The address is waiting for 50 products already |
| `NOT_FOUND` | 404 | No such subscription, or somebody else's |
| `CONFLICT` | 409 | It was notified or cancelled already |
| `RATE_LIMITED` | 429 | More than 30 requests per 15 minutes, per account or per IP for guests |

Guests get the same answer whether the address was on the list or not, so nobody can find out what somebody else is
waiting for.

## Settings

Emails use the SMTP settings in [EMAIL.md](EMAIL.md). Links and photos in them need `CLIENT_URL`. The only new variable
is optional: `STOCK_NOTIFICATION_RATE_LIMIT` (default 30).

## When something goes wrong

**Store admin > Email delivery**, type **Back in stock**: every email, the reason when it failed, and **Send again**.
Sending one again marks the subscription as notified too, and never sends it to someone who was told already.

## Code

| | |
| --- | --- |
| Model | `backend/src/models/StockNotification.ts` |
| Subscribing, restocks, the sweep | `backend/src/services/stockNotifications.ts` |
| What happens when an email is sent or fails | `backend/src/services/emailHooks.ts` |
| The email | `backend/src/views/emails/stockEmails.ts` |
| Button and dialog | `frontend/src/components/stock/`, `frontend/src/context/StockNotifyContext.tsx` |
| Account page | `frontend/src/pages/account/StockNotificationsPage.tsx` |
| Tests | `backend/test/stockNotifications.test.ts` |
