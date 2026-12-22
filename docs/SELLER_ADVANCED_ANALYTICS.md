# Seller Advanced Analytics

Sellers find deeper analytics at `/seller/analytics/advanced`. To get there, use **Seller Center → Advanced analytics**,
or the **Advanced analytics** button on `/seller/analytics`. The page has four sections, and one period applies to all
of them:

1. **Category performance**: which categories sell.
2. **Busy hours**: a day × time-of-day grid of orders.
3. **Order locations**: orders by division, district and city, with a map.
4. **Customer growth**: new and returning customers, and repeat buyers.

Every figure is computed on the server, by MongoDB aggregation over the shop's own orders. There is no stored copy, no
cache and no sample data. The money rules are the same as on the sales overview ([SELLER_ANALYTICS.md](SELLER_ANALYTICS.md)).

The code:
- Backend:
  - `services/advancedAnalytics.ts`, which reuses the order rules of `services/sellerAnalytics.ts`;
  - `utils/bdGeography.ts`, with the 8 divisions and the 64 districts;
  - `controllers/sellerAnalyticsController.ts`;
  - `validators/sellerAnalyticsValidator.ts`;
  - `views/analytics/exports.ts`, which builds the CSV files;
  - `routes/sellerRoutes.ts`.
- Shared types: `shared/src/analytics.ts`.
- Frontend:
  - `pages/seller/SellerAdvancedAnalytics.tsx`;
  - `components/seller/analytics/advanced/*`, plus `Section.tsx`, which is shared with the overview;
  - `api/sellerAnalyticsApi.ts`;
  - `utils/advancedAnalytics.ts`;
  - `styles/advanced-analytics.css`.
- Tests: `backend/test/advancedAnalytics.test.ts`.

## Which orders count

- **A sale** is the shop's part of an order that has been paid (`paymentStatus` paid or refunded) and still has money
  left after refunds. Its revenue is the shop's line total minus the shop's coupon share minus refunds. A sale falls on
  the day it was paid (`paidAt`, or `createdAt` for older orders). Pending, failed and unpaid cash-on-delivery orders
  don't count yet. Cancelled lines and refunded money don't count.
- **Busy hours** counts orders as they are placed (`createdAt`), paid or not, so it shows when customers order. Parts
  that were cancelled or returned are left out. Only the paid orders add to the grid's sales.
- Only the signed-in seller's lines and part of an order are read. In an order with items from several shops, other
  shops' items are never counted.

## 1. Category performance

`GET /api/v1/seller/analytics/categories?range=30d&sort=revenue&level=main`

| Column | Formula |
| --- | --- |
| Products | The shop's products in the category now. Archived products are left out. |
| Products sold | How many of them sold in the period. |
| Units sold | Σ (quantity − cancelled quantity) over paid lines. |
| Orders | Distinct orders with at least one of the category's products. Two phones in one order count as one order. |
| Sales | Σ of the kept units × the price they sold at, before coupons. A coupon covers the whole order, so it can't be split fairly between categories. |
| Share | category sales ÷ the shop's product sales × 100 |
| Average per product | sales ÷ products, or "—" when the shop no longer lists any. |

- **Categories:** each product has the category it is listed in (`categoryId`). Categories form a tree through
  `parentId`.
  - `level=main` groups products under their top-level category, using `$graphLookup` up the tree.
  - `level=exact` groups them by the category they are listed in, for example Smartphones.
- A product that has been deleted, or that has no category, shows as "No category / removed products".
- Categories with products but no sales in the period still appear, with zeros.
- **Sorts:** `revenue`, `units`, `orders`, `average`. Ties go to sales, then name.
- **The page:**
  - a bar chart of sales;
  - a bar chart of units;
  - a donut of the share of sales;
  - a ranking table with totals.
- **Colours:** each category keeps its colour whatever the sort or filter: up to 8 colours, then "Other". The palettes
  are checked for colour-blind separation, and each chart also has a table view.

## 2. Busy hours

`GET /api/v1/seller/analytics/busy-hours?range=30d`

- **Grid:** 7 rows, Saturday → Friday, as the week is laid out in Bangladesh. 8 columns of 3 hours: 12 AM–3 AM, 3 AM–6
  AM, … 9 PM–12 AM.
- **Time zone:** all in Bangladesh time. The server uses `$dayOfWeek` and `$hour` with `timezone: 'Asia/Dhaka'`, so
  23:50 on Monday and 00:10 on Tuesday fall in different cells. The browser's own time zone doesn't matter.
- **Empty cells** are real zeros. Every one of the 56 cells is always sent.
- **Shades:** compared with the busiest cell. Up to 25% is *low*, up to 50% *medium*, up to 75% *high*, and above that
  *peak*. Shades of one blue, with a legend.
- **Insights:**
  - busiest day and least active day (by orders);
  - busiest time slot (over all days);
  - the peak cell;
  - orders per hour = orders ÷ hours in the period.
- **Tooltip:** day, time range, orders and sales, on hover, on focus, or with the arrow keys. A table view lists every
  cell.

## 3. Order locations

`GET /api/v1/seller/analytics/locations?range=30d&groupBy=district&sort=orders&division=&district=&city=&page=1&limit=10`

**What an address holds.** Addresses have `street, city, state ("State / District"), postalCode, country`. They have no
division, no upazila and no coordinates. So:
- **District:** taken from the State / District field, or from the city when that names a district. Common spellings
  are matched: Chittagong → Chattogram, Comilla → Cumilla, Bogra → Bogura, Jessore → Jashore, Barisal → Barishal, and
  so on.
- **Division:** looked up from the district, using the official 64 → 8 table.
- **City / area:** the city field as typed, shown as "Mirpur, Dhaka".
- **Unrecognised places:** a place that isn't a Bangladesh district, or an address abroad, still counts. It is shown
  with a note ("(not a recognised district)") and is not put on the map. The page says how many such orders there are.

**Map.** One marker per district, placed at the district's headquarters town. A customer's own place is never shown.
- Markers close together form clusters; zoom in to split them.
- The marker popup gives orders, sales and unique customers, and has **Show only this district**, which sets the
  district filter.
- Wheel zoom works once the map has been clicked, so page scrolling doesn't get stuck on it.
- The map uses Leaflet and leaflet.markercluster. It loads only on this page, as a separate chunk.

**Tiles.** OpenStreetMap by default, so the seller's browser fetches map pictures from `tile.openstreetmap.org`. To use
another provider, set these when you build the frontend:

```
VITE_MAP_TILE_URL=https://{s}.tile.example.com/{z}/{x}/{y}.png
VITE_MAP_ATTRIBUTION=&copy; Example Maps
```

The page's Content Security Policy already allows `https:` images, so the tiles need no change to it. Leaflet's
cancelled tiles normally switch to a `data:` image, which the strict policy blocks. The map's own tile layer removes the
image source instead.

**Table and filters.**
- Group by division, district or city/area.
- Sort by orders, sales or customers.
- Pages of 10 (`limit` up to 50).
- Filters: division → district → city. Each list holds only the places the shop has sold to.

| Figure | Formula |
| --- | --- |
| Orders | The shop's paid parts delivered to that place |
| Unique customers | Distinct customer accounts among those orders |
| Sales | Seller revenue, as on the overview |
| Share | place sales ÷ sales in the filter × 100 |

**Privacy.** The server groups orders by country, district and city only. Street, postal code, name, phone and account
ids never leave the database.

## 4. Customer growth

`GET /api/v1/seller/analytics/customer-growth?range=30d`

A customer is an account that has made a sale for **this shop**. Buying from another shop doesn't make anyone a
returning customer here.

| Figure | Formula |
| --- | --- |
| Customers this period (active) | Customers with at least one sale in the period |
| New | Active customers whose first sale from the shop is in the period |
| Returning | Active customers who had bought from the shop before the period |
| Growth | (active − active in the previous period) ÷ previous × 100. With no customers in the previous period there is no %: `growthRate` is `null` and the card says "No data for" that period. |
| Repeat purchase rate | Active customers with 2+ sales in the period ÷ active × 100; `null` with no customers |
| Customers with 2+ orders | The count behind that rate |
| Average orders / revenue per customer | Sales in the period ÷ active customers |
| Customer base (line) | Customers who have ever bought from the shop, up to the end of each day, week or month |
| New vs returning (bars) | Per day, week or month. A customer is *new* in the bucket of their first sale and *returning* in later ones. |

- **Buckets:** days for up to 31 days, weeks for up to 92 days, and months for longer ranges, as on the overview.
- **Most valuable repeat customers:** the top 5 customers with 2+ sales in the period, ranked by sales.
  - They are shown as `Customer 4F2A9C`: the first 6 hex digits of an HMAC-SHA256 of shop + customer, keyed with
    `JWT_ACCESS_SECRET`.
  - The same person always has the same label in one shop, a different label in another shop, and it can't be turned
    back into an account.

## Period

The same filter as the overview: `today`, `yesterday`, `7d`, `30d` (default), `90d`, `this_month`, `last_month`,
`this_year` and `custom` (`from` / `to`, up to 731 days, never in the future). Days are Bangladesh days. The page keeps
the range in the URL, and the links between the two analytics pages keep it too.

## API rules

- All endpoints need a sign-in and the seller role. Customers and admins get `403`; guests get `401`.
- The shop is always the signed-in seller, from the token. Query schemas are strict, so a `sellerId` (or any unknown
  field) is rejected with `400 VALIDATION_ERROR`.
- Place filters accept letters, numbers and `.,'’()-`, up to 60 characters.
- Every response has the form `{ success: true, analytics: {…} }`. Errors are `{ success: false, code, message, errors }`.
- Rate limits, per account per 15 minutes:
  - `SELLER_ANALYTICS_RATE_LIMIT`: all `/api/v1/seller/analytics/*` together, 300 by default.
  - `ANALYTICS_EXPORT_RATE_LIMIT`: CSV downloads, 30 by default.

| Method | Endpoint | Extra query |
| --- | --- | --- |
| GET | `/api/v1/seller/analytics/categories` | `sort` (revenue, units, orders, average), `level` (main, exact) |
| GET | `/api/v1/seller/analytics/busy-hours` | none |
| GET | `/api/v1/seller/analytics/locations` | `groupBy`, `sort` (orders, revenue, customers), `division`, `district`, `city`, `page`, `limit` |
| GET | `/api/v1/seller/analytics/customer-growth` | none |
| GET | `/api/v1/seller/analytics/export?section=…` | `section` (categories, busy-hours, locations, customers) plus that section's options |

### CSV export

Each section has a **CSV** button. The file is named, for example, `shopsphere-locations-2026-11-22-to-2026-12-21.csv`
and covers the same period and filters as the page.
- Format: UTF-8 with a BOM, so Excel shows ৳ and Bangla correctly. Cells that start with `=`, `+`, `-` or `@` are
  escaped, so a spreadsheet won't run them as formulas.
- Headers: `Cache-Control: no-store, private`.
- Contents: locations give place names only; customers give the anonymous labels. There are no streets, names, phones,
  emails or ids.

### Sample responses

These come from the end-to-end run: 21 orders from 6 customers over the last two months. Some arrays are shortened.

`GET /api/v1/seller/analytics/categories?range=30d`

```json
{
  "success": true,
  "analytics": {
    "period": { "range": "30d", "firstDay": "2026-11-22", "lastDay": "2026-12-21", "unit": "day", "timezone": "Asia/Dhaka", "…": "…" },
    "sort": "revenue",
    "level": "main",
    "categories": [
      { "categoryId": "…", "name": "Electronics", "path": ["Electronics"], "products": 3, "productsSold": 3,
        "unitsSold": 21, "orders": 14, "revenue": 193650, "share": 90, "averagePerProduct": 64550 },
      { "categoryId": "…", "name": "Fashion", "path": ["Fashion"], "products": 2, "productsSold": 2,
        "unitsSold": 8, "orders": 7, "revenue": 21600, "share": 10, "averagePerProduct": 10800 }
    ],
    "totals": { "revenue": 215250, "unitsSold": 29, "orders": 18, "products": 5 }
  }
}
```

`GET /api/v1/seller/analytics/busy-hours?range=30d`

```json
{
  "success": true,
  "analytics": {
    "timezone": "Asia/Dhaka",
    "days": ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "slots": [0, 3, 6, 9, 12, 15, 18, 21],
    "cells": [[{ "orders": 0, "sales": 0 }, "… 8 cells per day, 7 days …"]],
    "totals": { "orders": 21, "sales": 215250 },
    "insights": { "busiestDay": 2, "quietestDay": 1, "busiestSlot": 6,
                  "peak": { "day": 2, "slot": 6, "orders": 6 }, "averagePerHour": 0.03 }
  }
}
```

That reads as: Monday is the busiest day, 6 PM – 9 PM the busiest time, and Monday 6 PM – 9 PM the peak, with 6 orders.

`GET /api/v1/seller/analytics/locations?range=30d`

```json
{
  "success": true,
  "analytics": {
    "groupBy": "district", "sort": "orders",
    "filters": { "division": null, "district": null, "city": null },
    "summary": { "orders": 18, "revenue": 215250, "customers": 6, "locations": 5,
                 "mostActiveCity": "Mirpur, Dhaka", "mostActiveDistrict": "Dhaka", "unmappedOrders": 1 },
    "rows": [
      { "key": "dis:Dhaka", "label": "Dhaka", "division": "Dhaka", "district": "Dhaka", "city": null,
        "country": "Bangladesh", "orders": 8, "customers": 2, "revenue": 101750, "share": 47.3 },
      { "key": "dis:Chattogram", "label": "Chattogram", "division": "Chattogram", "district": "Chattogram", "…": "…",
        "orders": 4, "customers": 1, "revenue": 90200 },
      { "key": "other:n a", "label": "N/A (not a recognised district)", "district": null, "orders": 1, "customers": 1, "revenue": 1450 }
    ],
    "page": 1, "pages": 1, "total": 5,
    "points": [ { "district": "Dhaka", "division": "Dhaka", "lat": 23.8103, "lng": 90.4125, "orders": 8, "customers": 2, "revenue": 101750 } ],
    "options": { "divisions": ["Chattogram", "Dhaka", "Rajshahi", "Sylhet"], "districts": [ { "name": "Bogura", "division": "Rajshahi" } ], "cities": ["Agrabad", "Dhanmondi", "Mirpur", "…"] }
  }
}
```

`GET /api/v1/seller/analytics/customer-growth?range=30d`

```json
{
  "success": true,
  "analytics": {
    "unit": "day",
    "summary": { "totalCustomers": 6, "activeCustomers": 6, "newCustomers": 3, "returningCustomers": 3,
                 "previousCustomers": 3, "growthRate": 100, "repeatPurchaseRate": 83.3, "multiOrderCustomers": 5,
                 "averageOrdersPerCustomer": 3, "averageRevenuePerCustomer": 35875 },
    "points": [ { "start": "2026-11-21T18:00:00.000Z", "end": "2026-11-22T18:00:00.000Z", "newCustomers": "…", "returningCustomers": "…", "totalCustomers": "…" } ],
    "topRepeatCustomers": [ { "label": "Customer 0E18CC", "orders": 4, "revenue": 90200 } ]
  }
}
```

## Database and speed

- **Indexes:** no new index. The existing `{ 'items.seller': 1, paidAt: -1 }` is used for sales, and
  `{ 'fulfillments.seller': 1, createdAt: -1 }` for busy hours.
- **Aggregation:** each endpoint is one aggregation, with one more for the category product counts. They match only the
  seller's orders, project only the seller's lines and part, and group in MongoDB, with `allowDiskUse` set. Orders are
  never loaded into the app.
  - Locations come back from MongoDB already grouped by (country, district, city). Only those groups reach the app,
    where the districts are recognised and the levels rolled up.
  - Customer growth reads each customer's history up to the end of the period, grouped per customer in MongoDB, since
    "returning" depends on purchases before the period.
- **Money:** rounded to 2 decimals at the end only.
- **Speed:** the test with 4,000 orders checks that each endpoint answers in under 5 seconds with correct totals.

## Testing

Automated:

```
cd backend
node --import ./test/useProjectTemp.ts --test --experimental-test-module-mocks test/advancedAnalytics.test.ts
```

`advancedAnalytics.test.ts` covers:
- **Categories:**
  - several categories, at both main and exact levels;
  - sorting;
  - an order with two products of one category, counted once.
- **No sales:** every section comes back empty, with an all-zero grid.
- **Busy hours:**
  - many orders in one slot;
  - different weekdays;
  - Monday 23:50 against Tuesday 00:10, across midnight;
  - unpaid and cancelled orders;
  - orders outside the period;
  - empty cells.
- **Locations:**
  - different districts;
  - an incomplete or unrecognised address;
  - several customers in one district;
  - division, district and city filters;
  - paging;
  - no street, name or phone in any response.
- **Customers:**
  - new against returning;
  - a customer who also buys from another shop, which doesn't count for this shop;
  - the previous period, and a fall to zero (−100%).
- **Other rules:**
  - cancelled and refunded orders are left out;
  - custom date ranges;
  - a seller asking for another shop's data with `sellerId` gets `400`, a customer `403`, a guest `401`;
  - bad filters;
  - CSV for each section, with no personal data;
  - 4,000 orders, each endpoint under 5 s.

By hand:

1. Sign in as a customer and order from a shop, with the address's **State / District** set, for example "Dhaka" or
   "Chittagong". Use a few accounts and districts.
2. As an admin, record the payment, or deliver the whole order. Cash on delivery counts once paid.
3. As the seller, open `/seller/analytics/advanced`:
   - The category rows add up to the shop's sales.
   - The busy-hours cell for the order's day and time lights up.
   - The district has a marker. Click it, then **Show only this district**.
   - The new customers show under *New*.
4. Order again with the same customer account. The next period shows them under *Returning*.
5. Change the period, try a custom range, download each CSV, and check light/dark mode and a phone-width window.
