# Seller Performance Analytics

Sellers find this page at `/seller/analytics/performance`. To get there, use **Seller Center → Product performance**,
or the **Product performance** button on the other analytics pages. The page has five sections, and one period applies
to all of them, with the period before for comparison:

- **A. Best-selling products**: what customers buy most.
- **B. Top-performing products**: the business each product brings, with a chart that compares products.
- **C. Cancellations**: the cancellation rate, who cancelled and why.
- **D. Returns**: the unit and order return rates, requests and refunds.
- **E. Promotions**: orders with a coupon or a campaign price, against the rest.

Every figure is computed on the server, by MongoDB aggregation over the shop's own part of real orders. There is no
stored copy, no cache and no sample data. Each section loads, fails and retries on its own, has its own filters, and
has a CSV export.

The code:
- Backend:
  - `services/performanceAnalytics.ts`, which reuses the order rules of `services/sellerAnalytics.ts`;
  - `controllers/sellerAnalyticsController.ts`;
  - `validators/sellerAnalyticsValidator.ts`;
  - `views/analytics/performanceExports.ts` (CSV);
  - `routes/sellerRoutes.ts`.
- Shared types: `shared/src/performance.ts`.
- Frontend:
  - `pages/seller/SellerPerformanceAnalytics.tsx`;
  - `components/seller/analytics/performance/*`;
  - `utils/performanceAnalytics.ts`;
  - `styles/performance-analytics.css`.
- Tests: `backend/test/performanceAnalytics.test.ts`.

## Privacy

Whose analytics they are comes only from the access token. A `sellerId` (or any unknown parameter) is refused with
**400**. Customers and admins get **403**, and requests without a token get **401**. A `product` or `category` filter
only ever matches the shop's own products, so another shop's id finds nothing. `product-trends` silently drops ids
that aren't the shop's.

## Formulas

The words used below:
- **Paid sale**: the shop's part of an order with `paymentStatus` paid or refunded, on the day it was paid (`paidAt`, or
  `createdAt` for old orders), and not cancelled.
- **Kept units** = quantity − cancelled − returned (`unitsLeft`).

### A and B: products (one aggregation, two rankings)

| Figure | Formula |
| --- | --- |
| Units sold | Σ kept units |
| Returned units | Σ units of completed returns |
| Orders | Distinct paid orders with the product (the totals row counts each order once, even with several products) |
| Revenue | Σ price × kept units (the price it sold for, before coupons) |
| Share | product revenue ÷ revenue of all products × 100 |
| Average price | Σ price × (quantity − cancelled) ÷ (quantity − cancelled) |
| Return rate | returned ÷ (quantity − cancelled) × 100 |
| Growth | (this period − previous) ÷ previous × 100, on units (A) or revenue (B). `null` ("New") when the previous was 0. |

Stock and rating are the product's current values. Sorting:
- **A:** most sold, revenue, most ordered, or fastest growing.
- **B:** revenue, units, orders, lowest return rate, or growth.

New products rank first when sorting by growth. Ties go to revenue, then title. The comparison chart
(`product-trends`) shows units and revenue per bucket for up to 5 products.

### C: cancellations

- The **cohort** is the orders placed (`createdAt`) in the period that have the shop's lines in the filter.
- An order **counts as cancelled** when none of those lines went ahead: cancelled units ≥ ordered units, or the shop's
  package is cancelled. It is **partly cancelled** when only some units were cancelled.
- **Cancellation rate** = cancelled orders ÷ orders × 100. Its change against the period before is in percentage
  points (`rateChange`).
- **Breakdowns** count each cancellation event once:
  - by initiator (customer / your shop / ShopSphere; a customer request that the shop agreed to counts as the
    customer's);
  - by reason, as recorded;
  - by the package status at the time (`previousStatus`);
  - by product (cancelled ÷ ordered units) and by category.
- **Impact** is the value of the cancelled items, split into before payment and refunded.
- The `by` filter narrows the breakdowns, not the rate.
- Reasons are never invented. Old orders without a recorded reason simply don't appear in the reason breakdown.

### D: returns

| Figure | Formula |
| --- | --- |
| Unit return rate | returned units (completed returns only) ÷ units sold (quantity − cancelled) in paid sales of the period × 100 |
| Order return rate | orders with ≥ 1 returned unit ÷ paid orders × 100 |
| Requests | Every return on the shop's package in those orders, by status (requested, approved, rejected, completed) and by reason |
| Refunds for returns | Σ refund of completed returns (after coupon shares) |
| Refunds without a return | The value of items cancelled after payment, which was refunded although nothing came back |

- Pending, approved and rejected returns are never counted as returned.
- A partial return counts only its units.
- The `status` filter narrows the requests, not the rate.

### E: promotions

- **Orders**: the shop's paid sales with revenue left (as for the average order value).
- **Coupon discount**: the package's coupon share (`fulfillments[].discount`).
- **Campaign discount**: (regular price − sale price) × kept units, for lines bought at a campaign price.
- **A promo order** is one where either discount > 0.
- **Promotion rate** = promo orders ÷ orders × 100. **Average discount** = discount ÷ promo orders.
- The per-promotion table groups by coupon (code, kind, type, status) or campaign (name, type, status).

What counts as a promotion:
- **Shops can't create coupons on ShopSphere.** Every coupon (welcome, referral, promo code) and every campaign is
  ShopSphere's, so the table only shows promotion types that exist.
- Free-delivery coupons aren't counted: delivery is ShopSphere's, not the shop's.
- The page never says a promotion *caused* a sale. It shows orders that *used* one.

## API

All are `GET`, for 🔒 sellers, and take `range=today|yesterday|7d|30d|90d|this_month|last_month|this_year|custom` (with
`from`/`to` as YYYY-MM-DD for custom).

| Path | More parameters |
| --- | --- |
| `/api/v1/seller/analytics/best-sellers` | `sort=units\|revenue\|orders\|growth`, `category`, `page`, `limit` (≤ 50) |
| `/api/v1/seller/analytics/top-sellers` | `sort=revenue\|units\|orders\|return_rate\|growth`, `category`, `page`, `limit` |
| `/api/v1/seller/analytics/product-trends` | `products=id,id,…` (1–5) |
| `/api/v1/seller/analytics/cancellations` | `by=customer\|seller\|admin`, `product`, `category` |
| `/api/v1/seller/analytics/returns` | `status=requested\|approved\|rejected\|completed`, `product`, `category` |
| `/api/v1/seller/analytics/promotions` | `type=all\|coupon\|campaign` |
| `/api/v1/seller/analytics/export` | `section=best-sellers\|top-sellers\|cancellations\|returns\|promotions` plus that section's filters (CSV) |

Every response is `{ success: true, analytics: {…} }`, and empty periods give zeros, `null` rates and empty lists.
Errors use the usual `{ success: false, code, message, errors }`. Requests share the existing limits
(`SELLER_ANALYTICS_RATE_LIMIT`, and `ANALYTICS_EXPORT_RATE_LIMIT` for CSV).

### Sample responses (shortened)

Cancellations (the test scenario: one cancel each by a customer, the shop and ShopSphere):

```json
{
  "success": true,
  "analytics": {
    "current": { "orders": 4, "cancelledOrders": 2, "partlyCancelledOrders": 1, "rate": 50 },
    "previous": { "orders": 0, "cancelledOrders": 0, "partlyCancelledOrders": 0, "rate": null },
    "rateChange": null,
    "cancellations": 3, "cancelledUnits": 5,
    "impact": { "total": 2200, "beforePayment": 1900, "refunded": 300 },
    "byInitiator": [{ "key": "customer", "label": "Customer", "count": 1, "units": 2, "value": 1300 }, "…"],
    "products": [{ "title": "Smart Watch", "orderedUnits": 4, "cancelledUnits": 4, "rate": 100, "value": 1200 }, "…"],
    "insights": { "mostCancelledProduct": "Smart Watch", "commonestReason": "…", "worstPeriod": { "…": "…" }, "sellerShare": 33.3 }
  }
}
```

Returns (one partial, one whole, one rejected and one waiting, plus a refund without a return):

```json
{
  "current": { "soldUnits": 8, "returnedUnits": 3, "rate": 37.5, "orders": 5, "ordersWithReturns": 2, "orderRate": 40 },
  "requests": { "total": 4, "requested": 1, "approved": 0, "rejected": 1, "completed": 2 },
  "refunds": { "returns": 1600, "withoutReturn": 300 },
  "insights": { "mostReturned": "Smart Watch", "highestRate": "Smart Watch", "lowestRate": "Galaxy Phone", "worstCategory": "Electronics › Wearables" }
}
```

Promotions:

```json
{
  "summary": { "orders": 4, "promoOrders": 3, "promoRate": 75, "promoRevenue": 2570, "otherRevenue": 1000,
               "discount": 330, "couponDiscount": 230, "campaignDiscount": 100, "averageDiscount": 110 },
  "promotions": [
    { "kind": "coupon", "name": "SAVE10", "type": "percentage", "category": "promo", "status": "active", "orders": 2, "sales": 2070, "discount": 230 },
    { "kind": "campaign", "name": "Winter Sale", "type": "flash_sale", "status": "active", "orders": 1, "sales": 500, "discount": 100 }
  ]
}
```

## Performance

- Every section is a single aggregation (product rankings use two: sales, and distinct orders). It starts from the
  existing order indexes (`items.seller` with `paidAt` or `createdAt`), as the other analytics pages do.
- Only per-product rows (the shop's own catalogue) and group totals come back to the app. Orders are never loaded into
  memory.
- No new index was needed for analytics. The returns feature added one sparse index for the admin return list.
