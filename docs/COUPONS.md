# Coupons

There are three kinds. Customers type all of them into the same field at checkout, one per order.

- **Welcome coupons**: one personal coupon for every new member.
- **Referral coupons**: personal as well, for inviting a friend or joining through one ([REFERRALS.md](REFERRALS.md)).
  They are used, given back and refused exactly like welcome coupons.
- **Promo codes**: made by an admin, for anyone who knows the code. See [below](#promo-codes).

# Welcome coupons

Every new member gets one coupon and a welcome email with the code in it. By default: 10% off, up to ৳500, on one
order of ৳1,000 or more, valid for 30 days.

## Who gets one, and when

| Account | Coupon |
| --- | --- |
| Signed up with email | When the 6-digit code is verified; before that there is no account |
| First sign-in with Google | Right away |
| Seller | The same: in the email and under **My coupons**, but without the pop-up |
| Admin, and accounts that existed before this feature | No |

`services/welcome.ts` first creates the coupon, then queues the email. Doing it again changes nothing: the database
allows one welcome coupon per user, and one welcome email per user. If the email fails, the coupon still works and the
email is retried (see [EMAIL.md](EMAIL.md)). If the server stops halfway, the worker finishes the job later
(`User.welcomePending`).

Codes look like `WELCOME-7KX92PAB`: 8 characters from Node's secure random generator, without 0/O and 1/I/L. A unique
index on the code rules out doubles.

## Changing the rules

Admins change the percentage, maximum, minimum purchase and validity on `/admin/coupons?tab=welcome`, or switch the coupon off.
**Only new coupons follow the new rules**; the ones already given out keep theirs. The starting values and the
allowed ranges are in `backend/src/config/couponConfig.ts`.

The same page lists every coupon (status, dates, order number), searchable by code, email or user ID.

## Using a coupon

1. The customer enters the code at checkout, or clicks the suggestion there. `POST /api/v1/coupons/validate` looks up the
   prices itself and returns the discount. This does not use the coupon up.
2. `POST /api/v1/orders` with `couponCode` checks everything again and uses the coupon in one atomic update. Of two
   orders placed at the same moment, only one gets it. A coupon problem means no order is placed.
3. The order keeps `couponCode` and `discount`, and shows them on the order page and in the emails. `Order.coupon` has
   the coupon as it was at that moment: its id, type, value, maximum, and what the products cost that it was for
   (`eligibleSubtotal`). It never changes. Orders from before this was added don't have it.

The checkout keeps the applied code (only the code) in `sessionStorage` for this tab. After a reload it asks the server
again what it takes off now.

- The minimum purchase and free delivery are counted on the product prices before the discount and without delivery.
- With cash on delivery, a coupon is used when the order is **placed**.
- Cancelling the order gives the coupon back, with its **original end date**. The same happens if the order
  couldn't be saved.
- "Valid until 12 January" includes the whole day in Bangladesh.

# Promo codes

Admins make and change them on `/admin/coupons`.

| Rule | Meaning |
| --- | --- |
| Type | A percentage (with an optional maximum), a fixed amount, or free shipping |
| Minimum purchase | All products in the order together, before delivery, also those without a discount |
| Start and end date | Days in Bangladesh. Both days count |
| Total limit, limit per customer | Counted in orders. Empty: no limit |
| First order only | The customer has no other order that isn't cancelled |
| Categories, products and shops | Only these get the discount: a product that is in one of the categories (or below it), **or** is one of the products, **or** is sold by one of the shops. None chosen: everything |
| Switched on | Off: nobody can use it |

- Capital letters and spaces don't matter: ` save 20 ` is `SAVE20`.
- A discount is never more than the products cost. Free shipping is refused when delivery is free anyway.
- A code that was used can't be renamed or deleted, only switched off. Placed orders keep their discount, whatever
  is changed later.
- Codes starting with `WELCOME-` are kept for new members.

## Numbers

The top of `/admin/coupons` shows all codes together: how many there are, are active and have expired, how often they
were used, what customers saved, and the five most used ones. The page of one code has its own numbers and lists the
orders. Both leave out orders that were cancelled as a whole.

## Counting the uses

`Coupon.usedCount` counts for the total limit. `CouponUsage` has one document per order, with the customer and what
they saved; its unique index `coupon + user + slot` makes the limit per customer hold when orders arrive together.
Both change in the same transaction as the order. On a MongoDB without transactions the use is written first and
taken back if the order can't be saved.

- Checking a code at checkout uses nothing.
- Cancelling the **whole** order gives the use back. Cancelling a part doesn't, and the customer gets back what that
  part cost after its own share of the discount.

## The total the customer saw

`POST /api/v1/orders` takes `expectedTotal`. If the server comes to another total (a price or a code was changed in the
meantime), it answers 409 `PRICE_CHANGED` with the current `prices` and places nothing. The checkout shows the new
total, and the customer decides.

# Reference

## API

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/v1/coupons/welcome-offer` | Public: what new members get now |
| GET | `/api/v1/coupons/my-coupons` | 🔒 Own coupons |
| GET | `/api/v1/coupons/:id` | 🔒 One own coupon |
| POST | `/api/v1/coupons/validate` | 🔒 Body: `code`, `items` |
| POST | `/api/v1/orders` | 🔒 Takes an optional `couponCode` |
| GET | `/api/v1/admin/coupons` | 🔒 Admin. Query: `status` (`all`, `active`, `used`, `expired`), `search`, `page` |
| GET, POST | `/api/v1/admin/promo-codes` | 🔒 Admin. Query: `status` (`all`, `active`, `scheduled`, `used_up`, `expired`, `disabled`), `search`, `page`, `limit` |
| GET, PUT, DELETE | `/api/v1/admin/promo-codes/:id` | 🔒 Admin. `PUT` replaces all rules |
| PATCH | `/api/v1/admin/promo-codes/:id/status` | 🔒 Admin. Body: `enabled` |
| GET | `/api/v1/admin/promo-codes/analytics` | 🔒 Admin. All codes together, and the five most used |
| GET | `/api/v1/admin/promo-codes/:id/analytics` | 🔒 Admin. Orders, customers, total discount, order value, and the orders themselves |
| GET, PUT | `/api/v1/admin/coupons/settings` | 🔒 Admin. `enabled`, `discountPercent`, `maxDiscount`, `minPurchase`, `validityDays` |

| Error code | Status | Message |
| --- | --- | --- |
| `COUPON_INVALID` | 404 | Invalid coupon code. |
| `COUPON_NOT_YOURS` | 403 | This coupon is not assigned to your account. |
| `COUPON_USED` | 409 | You have already used this coupon. |
| `COUPON_EXPIRED` | 409 | This coupon has expired. |
| `COUPON_DISABLED` | 409 | This coupon is not active. |
| `COUPON_MIN_PURCHASE` | 409 | Minimum purchase amount of ৳1,000 is required. |
| `COUPON_NOT_STARTED` | 409 | This coupon can be used from 1 January 2027. |
| `COUPON_USED_UP` | 409 | This coupon has reached its usage limit. |
| `COUPON_NOT_ELIGIBLE` | 409 | This coupon is only for your first order. |
| `COUPON_NOT_APPLICABLE` | 409 | This coupon isn’t valid for the products in your cart. |

Code checks are limited per 15 minutes (`COUPON_CHECK_RATE_LIMIT`, default 120), and orders per account
(`ORDER_PLACE_RATE_LIMIT`, default 60). No other setting is needed in `.env`.

## Testing

`npm test` in `backend` covers this in `test/coupons.test.ts` and `test/promoCodes.test.ts`, with an in-memory database and no real email.
To see the email in a browser: `npm run email:preview`.
