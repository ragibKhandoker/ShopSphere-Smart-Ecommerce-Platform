# Seller Store Analytics

Sellers see how their shop is doing at `/seller/analytics` (**Seller Center → Store analytics**, or **Analytics** on the
shop overview). The page shows:

- sales, orders, average order value (AOV) and platform fees, each compared with the period before;
- net earnings and a financial breakdown;
- sales over time and orders by status;
- top products and recent orders.

Every figure is worked out on the server with MongoDB aggregation from the shop's own orders. Nothing is stored, cached,
estimated or sent by the page.

The code:
- Backend: `services/sellerAnalytics.ts`, `controllers/sellerAnalyticsController.ts`,
  `validators/sellerAnalyticsValidator.ts` and `routes/sellerRoutes.ts`.
- Commission: `models/CommissionSettings.ts`, `services/commission.ts` and `controllers/commissionController.ts`.
- Shared types: `shared/src/analytics.ts`.
- Frontend: `pages/seller/SellerAnalytics.tsx`, `components/seller/analytics/*`, `api/sellerAnalyticsApi.ts`,
  `utils/sellerAnalytics.ts` and `styles/seller-analytics.css`.
- Tests: `backend/test/sellerAnalytics.test.ts`.

Categories, busy hours, order locations and customer growth are on a second page, `/seller/analytics/advanced`. See
[SELLER_ADVANCED_ANALYTICS.md](SELLER_ADVANCED_ANALYTICS.md).

## Platform commission

ShopSphere had no commission before this feature, so there was no rate to read. Now:

- **Admins set it** at `/admin/sellers`. Under **Platform commission** they set the rate for all shops, from 0 to 50%
  with up to 2 decimals. The **Commission** button on an approved shop gives that shop a rate of its own, or puts it
  back on the platform rate.
- The platform rate is **0% until an admin sets it**. Nothing is assumed.
- **Each order keeps its rate.** When an order is placed, each seller's part (`Order.fulfillments[].commissionRate`)
  records the rate that applied to that shop at that moment: its own rate, or else the platform rate. Changing a rate
  later never changes orders that were already placed. Different orders, and different shops in one order, can have
  different rates.
- Orders placed **before this feature** have no rate. No fee is counted on them. The page says how many there are
  (`commission.ordersWithoutRate`), so it is never a silent zero.
- The rate is never shown to customers: it is not part of the customer's order response.
- Changes are written to the audit log as `commission.updated` and `seller.commission_updated`.

## The formulas

All money is in taka, rounded to 2 decimals per order part and per total.

The **money** figures cover a seller's part of every **paid** order. Paid means `paymentStatus` is `paid`, or
`refunded` after a full refund. Each order is counted on the day it was paid (`paidAt`). Old paid orders without a
`paidAt` are counted on the day they were placed. For one order part:

| Figure | How it is worked out |
| --- | --- |
| Gross sales | Σ price × quantity of the seller's own lines, less the value of their items cancelled **before** payment (a cancellation with no refund) |
| Discounts | The part's share of the coupon (`fulfillments[].discount`, split at checkout). It is 0 once the part is cancelled, because the coupon went back with the refund. |
| Refunds | The value of the seller's items in cancellations **with** a refund (cancelled after the customer had paid), plus completed returns ([RETURNS.md](RETURNS.md)) |
| Seller revenue (**Total sales**) | max(0, gross − discounts − refunds) |
| Platform fee | seller revenue × the part's recorded `commissionRate` ÷ 100. With no recorded rate, the fee is 0. |
| Other deductions | 0. ShopSphere has no other charges today. The line is there so the sum is complete. |
| Net earnings | seller revenue − platform fee − other deductions |

Totals for the period:
- **AOV** = seller revenue ÷ eligible orders. *Eligible orders* are paid order parts with revenue left over, so
  cancelled orders and fully refunded orders are left out.
- **Effective fee rate** = platform fees ÷ seller revenue.
- **% change** = (current − previous) ÷ previous. When the previous period is 0, the change is `null` and the page shows
  "No data for …" or "New", never a made-up percentage.

What a seller's earnings never include:
- **Shipping.** The shipping fee belongs to the platform.
- **Taxes and gateway charges.** None exist: ShopSphere takes Cash on Delivery only.
- **Other sellers' items.** In an order with products from several shops, each shop counts only its own lines, its own
  coupon share, refunds of its own items and its own commission. A line is counted for the seller in `items[].seller`,
  and the part with that seller in `fulfillments[].seller`. Nothing is counted twice.

The **order counts** cover orders placed in the period (`createdAt`) that include the seller's products, grouped by the
status of the seller's part:

| Card / group | Statuses |
| --- | --- |
| Completed | delivered |
| Pending (open) | pending, confirmed, processing, packed, shipped, out_for_delivery, delivery_failed |
| Cancelled | cancelled, returned |

The orders donut shows these groups: pending, processing (confirmed, processing, packed), shipping (shipped, out for
delivery), delivery failed, delivered, cancelled and returned. The table view lists each real status.

**Top products** cover units paid for and kept: quantity − cancelled quantity, from paid orders whose part isn't
cancelled. The value is at the price the product sold for, before coupons.
- Products can be sorted by revenue, units sold or number of orders.
- Stock comes from the product, and only from the seller's own product.
- *Share* is the product's part of the shop's product sales in the period.

**Recent orders** are the latest 8 orders placed in the period. Each shows:
- only the seller's own lines;
- *your amount*: the part's subtotal less its coupon share (crossed out if the part was cancelled);
- the status of the seller's part;
- the payment status. A part cancelled before payment shows "Nothing to pay", even when the rest of the order was paid.

No customer name, address, phone or email is sent.

### How cancellations and refunds change the numbers

| What happened | Effect |
| --- | --- |
| Cancelled before payment (customer, seller or admin) | Not in sales, fees or AOV. Counted under *Cancelled* in orders. |
| Some items cancelled before payment, the rest delivered and paid | Gross sales leave the cancelled items out. No refund. |
| Some items cancelled after payment (admin, with a refund) | Gross keeps them, *Refunds* takes them off, and the fee is on what is left. The order stays in AOV. |
| Every item of the part cancelled after payment | Revenue 0, so no fee and not in AOV. Shown under *Refunds* and in *refunded orders*. |
| Payment `pending` or `failed` | Never in sales or fees. COD orders are paid on delivery, so `failed` is never set today, but it would be left out. |

On ShopSphere a COD order becomes **paid** in one of two ways:
- an admin delivers the whole order;
- an admin records the payment with `PATCH /api/v1/orders/:id/payment`.

A part the seller marks delivered counts as a sale only once the order is paid.

## Date ranges

All ranges use Bangladesh days (Asia/Dhaka, UTC+6). Each period is compared with the one right before it, of the same
length.

| Range | Period | Compared with |
| --- | --- | --- |
| `today` | Today so far | The same hours yesterday |
| `yesterday` | Yesterday | The day before |
| `7d`, `30d`, `90d` | The last 7 / 30 / 90 days, including today | The same number of days before |
| `this_month` | From the 1st until now | The same part of last month |
| `last_month` | Last calendar month | The month before it |
| `this_year` | From 1 January until now | The same part of last year |
| `custom` | `from` to `to` (YYYY-MM-DD, both included, at most 731 days, never in the future) | The same number of days before |

The chart's points are per day for up to 31 days, per week for up to 92 days, and per month for longer ranges.

## API

Rules for every endpoint:
- Requires a sign-in and the **seller** role (`authMiddleware`, `authorize('seller')`).
- The shop is always the signed-in seller (`req.user.id`). The query accepts only `range`, `from` and `to` (plus `sort`
  for top products). Anything else, such as `sellerId`, is rejected with `400 VALIDATION_ERROR`.
- Customers and admins get `403`. Guests get `401`.

| Method | Endpoint | Returns `analytics` with |
| --- | --- | --- |
| GET | `/api/v1/seller/analytics/overview` | `period`, `money {current, previous}`, `orders {current, previous}`, `changes`, `commission` |
| GET | `/api/v1/seller/analytics/sales` | `period`, `unit`, `points[{start, end, revenue, orders}]`, `total`, `orders` |
| GET | `/api/v1/seller/analytics/orders` | `period`, `total`, `byGroup`, `byStatus`, `refunded` |
| GET | `/api/v1/seller/analytics/financial-breakdown` | `period`, `current`, `previous` (each a `MoneyFigures`) |
| GET | `/api/v1/seller/analytics/top-products?sort=revenue\|units\|orders` | `period`, `sort`, `products[]` (top 10) |
| GET | `/api/v1/seller/analytics/recent-orders` | `period`, `orders[]` (latest 8) |

The query is `range` (default `30d`), plus `from` and `to` only with `range=custom`. Errors use the usual form
`{ success: false, code, message, errors }`.

Admin endpoints (admin role):

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/v1/admin/commission` | `{ commission: { platformRate, updatedAt, sellersWithOwnRate } }` |
| PUT | `/api/v1/admin/commission` | Body `{ platformRate }` (0–50, at most 2 decimals) |
| PATCH | `/api/v1/admin/sellers/:id/commission` | Body `{ rate }`: a number, or `null` to use the platform rate |

### Sample responses

These come from the end-to-end run. The shop sold 12 orders over the last two months at an 8% platform rate. One order
today was partly refunded (one watch, ৳4,200).

`GET /api/v1/seller/analytics/overview?range=30d`

```json
{
  "success": true,
  "analytics": {
    "period": { "range": "30d", "firstDay": "2026-11-22", "lastDay": "2026-12-21", "previousFirstDay": "2026-10-23",
                "previousLastDay": "2026-11-21", "unit": "day", "timezone": "Asia/Dhaka", "start": "…", "end": "…",
                "previousStart": "…", "previousEnd": "…" },
    "money": {
      "current": { "grossSales": 158950, "discounts": 0, "refunds": 4200, "sellerRevenue": 154750,
                   "platformFees": 12380, "otherDeductions": 0, "netEarnings": 142370, "eligibleOrders": 10,
                   "averageOrderValue": 15475, "effectiveFeeRate": 8, "refundedOrders": 1 },
      "previous": { "grossSales": 48800, "sellerRevenue": 48800, "platformFees": 3904, "eligibleOrders": 4,
                    "averageOrderValue": 12200, "…": "…" }
    },
    "orders": { "current": { "total": 14, "completed": 10, "pending": 3, "cancelled": 1 },
                "previous": { "total": 4, "completed": 4, "pending": 0, "cancelled": 0 } },
    "changes": { "sales": 217.1, "orders": 250, "averageOrderValue": 26.8, "platformFees": 217.1, "netEarnings": 217.1 },
    "commission": { "currentRate": 8, "source": "platform", "ordersWithoutRate": 0 }
  }
}
```

`GET /api/v1/seller/analytics/orders?range=30d`

```json
{ "success": true, "analytics": { "period": { "…": "…" }, "total": 14,
  "byGroup": { "pending": 1, "processing": 1, "shipping": 1, "delivery_failed": 0, "delivered": 10, "cancelled": 1, "returned": 0 },
  "byStatus": { "pending": 1, "packed": 1, "shipped": 1, "delivered": 10, "cancelled": 1 }, "refunded": 1 } }
```

`GET /api/v1/seller/analytics/top-products?range=30d&sort=units`

```json
{ "success": true, "analytics": { "period": { "…": "…" }, "sort": "units", "products": [
  { "productId": "…", "title": "Wireless Earbuds Pro", "image": "…", "slug": "…", "unitsSold": 8, "revenue": 23600,
    "orders": 5, "stock": 46, "share": 15.3 }, "…" ] } }
```

`GET /api/v1/seller/analytics/recent-orders?range=30d`

```json
{ "success": true, "analytics": { "period": { "…": "…" }, "orders": [
  { "id": "…", "orderNumber": "SS-261221-52937", "createdAt": "…", "itemCount": 3, "amount": 7150,
    "items": [{ "title": "Smart Watch Series 5", "image": "…", "quantity": 2 }, { "title": "Wireless Earbuds Pro", "image": "…", "quantity": 1 }],
    "status": "delivered", "paymentStatus": "paid" }, "…" ] } }
```

## Database

The analytics use these indexes:
- `{ 'items.seller': 1, paidAt: -1 }` for paid orders of a seller;
- the existing `{ 'fulfillments.seller': 1, createdAt: -1 }` for orders placed in a period.

Each request is one aggregation per figure. It matches only the seller's orders in the period and the period before,
projects only the seller's lines and part, and groups on the server. Orders are never loaded into the app's memory.

## The page

- **Period**: the 8 presets plus a custom range, picked with two date fields. The range and the top-products sort are
  kept in the URL (`?range=7d&sort=units`), so a reload or a shared link shows the same view.
- **Cards**: total sales (with a small trend), total orders (delivered / open / cancelled), AOV (with the previous
  value), and platform fees (the effective rate and the rate for new orders). Each card has an ⓘ that explains the
  figure.
- **Net earnings**: gross sales − discounts − refunds − platform commission − other deductions = net earnings, with the
  change.
- **Sales over time**: the existing dashboard line chart. It has a hover or keyboard tooltip and a table view.
- **Orders by status**: a donut chart with a legend that gives every count and %, and a table view.
- **Financial breakdown**: a waterfall from gross sales to net earnings, plus a table comparing each line with the
  previous period.
- **Top products** and **Recent orders**, each with a *View* link to `/seller/orders/:id`.
- Each section loads on its own, so one failure doesn't blank the others. A section shows a skeleton while loading, an
  empty state when there is nothing to show, and an error with **Try again** if it fails. Light and dark modes and
  phone, tablet and desktop layouts are supported.

## Testing

Automated:

```
cd backend
npm test                                   # everything
node --import ./test/useProjectTemp.ts --test --experimental-test-module-mocks test/sellerAnalytics.test.ts
```

`sellerAnalytics.test.ts` builds real orders through the endpoints (place, move along, confirm payment, cancel, refund)
and covers:
- several completed orders and no orders;
- pending orders and cancelled orders;
- items cancelled before payment;
- partial and full refunds after payment;
- several products in one order, and an order with products from several shops;
- the shop's own rate against the platform rate, and the recorded rate not changing later;
- orders from before commissions;
- coupon shares;
- failed and pending payments;
- date ranges, comparison with the previous period, and buckets in Bangladesh time;
- one seller asking for another's data, other roles and guests;
- checks of the date filters.

By hand:

1. As an admin, open `/admin/sellers` and set the platform commission, for example 10%. Give one approved shop its own
   rate with **Commission**.
2. As a customer, order products from two shops.
3. As each seller, move their part to delivered at `/seller/orders`. As an admin, record the payment, or deliver the
   whole order.
4. As a seller, open `/seller/analytics`. Sales, fees (at that shop's rate) and net earnings show only that shop's part.
5. As an admin, cancel one item of a paid order (`/admin/orders`, with an override). The seller's *Refunds* goes up, and
   sales and fees go down.
6. Change the period, try a custom range, sort the top products, and switch between light and dark mode.
