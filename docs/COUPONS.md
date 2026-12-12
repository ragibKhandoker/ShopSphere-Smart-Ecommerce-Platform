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

Admins change the percentage, maximum, minimum purchase and validity on `/admin/coupons`, or switch the coupon off.
**Only new coupons follow the new rules**; the ones already given out keep theirs. The starting values and the
allowed ranges are in `backend/src/config/couponConfig.ts`.

The same page lists every coupon (status, dates, order number), searchable by code, email or user ID.

## Using a coupon

1. The customer enters the code at checkout, or clicks the suggestion there. `POST /api/coupons/validate` looks up the
   prices itself and returns the discount. This does not use the coupon up.
2. `POST /api/orders` with `couponCode` checks everything again and uses the coupon in one atomic update. Of two
   orders placed at the same moment, only one gets it. A coupon problem means no order is placed.
3. The order keeps `couponCode` and `discount`, and shows them on the order page and in the emails.

- The minimum purchase and free delivery are counted on the product prices before the discount and without delivery.
- With cash on delivery, a coupon is used when the order is **placed**.
- Cancelling the order gives the coupon back, with its **original end date**. The same happens if the order
  couldn't be saved.
- "Valid until 12 January" includes the whole day in Bangladesh.

## API

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/coupons/welcome-offer` | Public: what new members get now |
| GET | `/api/coupons/my-coupons` | 🔒 Own coupons |
| GET | `/api/coupons/:id` | 🔒 One own coupon |
| POST | `/api/coupons/validate` | 🔒 Body: `code`, `items` |
| POST | `/api/orders` | 🔒 Takes an optional `couponCode` |
| GET | `/api/admin/coupons` | 🔒 Admin. Query: `status` (`all`, `active`, `used`, `expired`), `search`, `page` |
| GET, PUT | `/api/admin/coupons/settings` | 🔒 Admin. `enabled`, `discountPercent`, `maxDiscount`, `minPurchase`, `validityDays` |

| Error code | Status | Message |
| --- | --- | --- |
| `COUPON_INVALID` | 404 | Invalid coupon code. |
| `COUPON_NOT_YOURS` | 403 | This coupon is not assigned to your account. |
| `COUPON_USED` | 409 | You have already used this coupon. |
| `COUPON_EXPIRED` | 409 | This coupon has expired. |
| `COUPON_DISABLED` | 409 | This coupon is not active. |
| `COUPON_MIN_PURCHASE` | 409 | Minimum purchase amount of ৳1,000 is required. |

Code checks are limited per 15 minutes (`COUPON_CHECK_RATE_LIMIT`, default 120). No other setting is needed in `.env`.

## Testing

`npm test` in `backend` covers this in `test/coupons.test.ts`, with an in-memory database and no real email.
To see the email in a browser: `npm run email:preview`.
