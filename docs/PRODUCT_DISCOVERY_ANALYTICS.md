# Product Discovery Analytics

Sellers find this page at `/seller/analytics/product-discovery`. To get there, use **Seller Center → Product
discovery**, or the **Product discovery** button on the other analytics pages. One period applies to the whole page,
and each figure is compared with the period before. The page has four sections:

- **A. Overview**: four headline figures (failed searches, product views, unique viewers and wishlist additions), plus
  the top findings from the other sections.
- **B. Failed searches**: searches related to the shop that found nothing, and how often they happen.
- **C. Most viewed products**: product page views, unique viewers, wishlists, units sold and an estimated conversion.
- **D. Most wishlisted products**: what customers save, what they add right now, and how it sells.

Admins get the same analytics for the whole platform at `/admin/product-analytics` (**Store admin → Product
analytics**). Four summary cards come first: total failed searches, unique failed queries, total product views and
wishlist additions, each with its change against the period before. Below them are three tabs: **Failed searches**,
**Most viewed** and **Most wishlisted**. The period and the open tab are kept in the URL, and only the open tab loads.
The old `/admin/search-insights` link redirects there.

Both pages offer **All time** as well as the usual periods (today, 7, 30 and 90 days, months, this year, custom). All
time starts on the day of the oldest search, view or wishlist event still kept. Nothing comes before it, so no change,
growth column or trending sort is shown for it.

Every figure is computed on the server, by MongoDB aggregation over real events. Nothing is cached, there is no sample
data, and no search query or product figure is hardcoded. Each section loads, fails and retries on its own, has its own
filters, and has a CSV export.

The code:
- Backend:
  - models: `models/SearchEvent.ts`, `models/ProductView.ts`, `models/WishlistEvent.ts`;
  - config: `config/discoveryConfig.ts`;
  - recording: `services/searchTracking.ts`, `services/wishlistActivity.ts`, plus the existing
    `services/productEngagement.ts` for views;
  - analytics: `services/discoveryAnalytics.ts`;
  - controllers: `controllers/discoveryAnalyticsController.ts`;
  - CSV: `views/analytics/discoveryExports.ts`;
  - validators: `validators/sellerAnalyticsValidator.ts` and `validators/searchValidator.ts`;
  - routes: `routes/sellerRoutes.ts`, `routes/adminRoutes.ts` and `routes/searchRoutes.ts`.
- Shared types: `shared/src/discovery.ts`.
- Frontend:
  - pages: `pages/seller/SellerProductDiscovery.tsx` and `pages/admin/AdminProductAnalyticsPage.tsx`;
  - components: `components/seller/analytics/discovery/*`. Each section takes a `scope` (`shop` or `platform`) and
    calls the seller or the admin endpoints;
  - helpers: `utils/productDiscovery.ts` and `utils/viewSource.ts` (where a product page was opened from);
  - styles: `styles/product-discovery.css`.
- Tests: `backend/test/productDiscoveryAnalytics.test.ts`.

No new model duplicates an existing one:
- Searches still use `SearchAnalytics` (popular searches) and `SearchClaim` (dedupe).
- Wishlists still use `Wishlist`, which holds what is in wishlists right now.
- Views still use `ProductEngagement` (homepage shelves) and `ProductEventSeen` (dedupe).

The three new collections hold only what these figures need and nothing already stored elsewhere: one row per counted
search, per counted product view, and per wishlist addition or removal.

## Privacy and access

- **Admins** see every shop's figures, only under `/api/v1/admin/analytics/*`, which needs the admin role. The service
  functions take a scope (`{ seller }` or `'platform'`), so seller and admin figures come from the same code.
- **Whose shop it is** comes only from the access token (`req.user.id`). A `sellerId` or any other unknown parameter
  is refused with **400**. Customers and admins get **403** on seller routes, and requests without a token get
  **401**. Product and category filters only match the shop's own products.
- **Failed searches for sellers** are limited to searches related to the shop. A failed search counts as related when
  at least one of these is true:
  - without the filters, the search finds a listed product of the shop (the shopper filtered it away);
  - its category (the filter category, or a category named in the query) is one the shop sells in, a subcategory of
    one, or the parent of one;
  - it was filtered by a brand the shop sells;
  - the query contains, as a word, a brand the shop sells (3 letters or more).

  Anything else stays out. The platform-wide view is under `/api/v1/admin/*` only, which needs the admin role.
- **No customer is ever identified.** Events store a keyed hash (HMAC with the server secret, a different one per
  purpose), never a user id, email, IP address or name. Responses and CSV files contain counts only.
- **Searches that look personal are not stored:** a query with an email address, 7 or more digits in a row, or a link.
- **Consent:** searches and views are counted only when the shopper accepted analytics cookies (the
  `X-Analytics-Consent: granted` header; see [COOKIE_CONSENT.md](COOKIE_CONSENT.md)). Wishlist events come from the
  customer's own action on their account and are counted either way, anonymised.
- **Who is counted:**
  - Searches and views by sellers and admins aren't counted.
  - Wishlists are customers only.
  - Bots aren't counted: a User-Agent with bot, crawler, spider, headless, curl, python, axios and the like.

## How events are recorded

### Searches: `POST /api/v1/search/results`

When the shop page (`/shop?q=`) shows the first page of a search's results, the browser sends `{ keyword, filters }`.
It does this once per search and filter set, without waiting for an answer, and never if the user has no consent. Then
the API:
1. Checks consent, bots and the role, as above. The rate limit is `SEARCH_RESULT_RATE_LIMIT` per IP per 15 minutes,
   and the request needs the `X-Requested-With` header (no cross-site posts).
2. Runs the same catalogue search as `/api/v1/products` itself, with the same filters, over listed products only. **The
   browser never says how many results there were**, so it can't fake a failed search.
3. Classifies the search, then stores it with the normalised query, category, device and the sellers whose products
   the search finds without the filters.

**Failed rule:** a search is **failed** when the search, with its filters, finds **zero** listed products. Results that
nobody clicks are still **successful**. A search that found products only before the filters (the filters removed
everything) is failed too, and still counts as related to the shops that sell those products.

**Dedupe:** one searcher's same query with the same filters counts once a day (a `SearchClaim` under
`results:` + hash). Guests behind one network count at most 10 times, so one person can't fake many visitors.

### Product views: `POST /api/v1/homepage/events` (existing)

The product page already sent `{ productId, type: 'view' }` for the homepage shelves. It now also sends `source`, which
is worked out from the page the shopper was on before. The possible values are search, category, home,
recommendation, wishlist, store, campaign, direct and other.

A view is counted only when **all** of these are true:
- the product is **listed** (published, approved, active);
- the visitor isn't a bot, a seller or an admin, and has consent;
- the visitor hasn't viewed the same product in the last `PRODUCT_VIEW_SESSION_MINUTES` (30 by default). A reload, or
  coming back soon, is the same visit.

The existing rate limit (`PRODUCT_EVENT_RATE_LIMIT`) still applies, as does the existing limit of 10 guests per
network. The browser can't add views: it sends one event, and the server decides whether it counts.

**Total views** are counted views. **Unique viewers** are different visitor hashes in the period. The two are kept
separate everywhere.

### Wishlist events

Recorded by the existing wishlist controller, after the change is saved:

| Action | Event |
| --- | --- |
| Add a product (`POST /api/v1/wishlist`) | `add`, only when it wasn't already in the wishlist |
| Merge a guest wishlist at sign-in | `add` for each product that was really added |
| Remove a product (`DELETE /api/v1/wishlist/:id`) | `remove`, only when it was there |
| Clear the wishlist | `remove` for each product that was there |

One customer's additions (or removals) of one product count once per 30 minutes, so toggling the heart doesn't create
growth. Recording never blocks or breaks the wishlist itself: if it fails, the wishlist answer is the same.

**Three wishlist figures:**
- **Additions**: add events in the period. Adding a product again after removing it counts again. With **All time**
  this is the historical total of additions; removals never lower it.
- **Active entries**: in wishlists right now, read from the `Wishlist` collection, whenever they were added.
- **Unique customers**: different customers who added the product in the period.

Events started being recorded with this feature. Earlier wishlist entries count as active, but not as additions. The
page says when tracking started (`trackingSince`).

## Formulas

| Figure | Formula |
| --- | --- |
| Total searches | Counted searches in the period that are related to the shop (all of them for admins) |
| Failed searches | Of those, the ones with status `failed` |
| Failed rate | failed ÷ total searches × 100; `null` without searches |
| Unique failed queries | Distinct normalised failed queries |
| Frequency (row) | Counted failed searches of that query |
| Unique searchers (row) | Distinct searcher hashes of that query |
| Total views | Counted views of the shop's products |
| Unique viewers | Distinct visitor hashes |
| Units sold | Σ (quantity − cancelled − returned) of paid orders in the period, the shop's items only |
| Conversion (estimate) | buyers ÷ viewers × 100. The viewers are signed-in customers who viewed the product in the period. The buyers are the viewers who paid for it within `VIEW_ATTRIBUTION_DAYS` (7) after their first view, with the item not fully cancelled. |
| Growth | (this period − previous) ÷ previous × 100; `null` ("New") when the previous period had none |

**Conversion is an estimate, and the page says so.**
- Guests can't be followed to an order, so they are left out of both sides.
- With fewer viewers than `MIN_CONVERSION_SAMPLE` (10), the rate is marked as not reliable.
- With no signed-in viewers, it shows "Not available".
- It never claims that the view caused the purchase.

Sorts:
- **Failed searches:** most frequent, most recent, trending (fastest growing).
- **Views:** most viewed, least viewed, unique viewers, trending, conversion, wishlists.
- **Wishlists:** most wishlisted (active entries), least wishlisted, trending, additions, sales, lowest stock.

"Least" ranks the products that had any activity in the period, fewest first. "Trending" isn't offered for all time.
A product only gets a "rising" insight with real history behind it: something in the previous period, and at least 3
(searches, additions) or 10 (views) in this one.

Tables show each product's current **price** and **stock**. For admins, a product that was deleted since keeps its
past figures and is shown as "Deleted product", with no price, stock or wishlist entries.

Insights are worked out from the same figures, and each names its numbers:
- **B:** the category with the most failed searches (3 or more), with a "Categories where searches fail" panel;
  most frequent failed query; high failed rate (3 or more failed searches and at least 20%); rising queries. A
  search's suggestions are up to 3 of the shop's listed products that share a word with it, as candidates for better
  titles or tags. **Nothing is ever created automatically.**
- **C:** most viewed; views without sales; many views and few sales; rising views; viewed and wished for.
- **D:** most added; wished for but out of stock; wished for and low in stock (3 or more active entries, stock 5 or
  less); wished for without sales; rising demand.

## Retention

Each event gets an `expiresAt` when it's stored, and a MongoDB TTL index deletes it after that:

| Collection | Setting | Default | Allowed |
| --- | --- | --- | --- |
| `searchevents` | `SEARCH_EVENT_DAYS` | 180 | 7–730 |
| `productviews` | `PRODUCT_VIEW_DAYS` | 180 | 7–730 |
| `wishlistevents` | `WISHLIST_EVENT_DAYS` | 365 | 7–1095 |

A changed setting applies to new events. When a chosen period starts before the oldest day still kept, the answer sets
`limitedByRetention: true` and the page says the first days can't be counted.

## API

Seller routes run after the seller check (token + role `seller`) and the analytics rate limit
(`SELLER_ANALYTICS_RATE_LIMIT`). Exports also pass `ANALYTICS_EXPORT_RATE_LIMIT`.

The period is set the same way on every route: `range=today|yesterday|7d|30d|90d|this_month|last_month|this_year|all|custom`,
and for `custom` also `from=YYYY-MM-DD&to=YYYY-MM-DD`. Admin routes have the same analytics rate limit as the seller
routes, per account.

| Method | Path | Parameters |
| --- | --- | --- |
| GET | `/api/v1/seller/analytics/product-discovery-overview` | period |
| GET | `/api/v1/seller/analytics/failed-searches` | period, `sort=frequent\|recent\|growth`, `category`, `q`, `device=desktop\|mobile\|tablet`, `page`, `limit` (10, up to 50) |
| GET | `/api/v1/seller/analytics/product-views` | period, `sort=views\|unique\|growth\|conversion\|wishlist`, `product`, `category`, `device`, `source`, `page`, `limit` |
| GET | `/api/v1/seller/analytics/wishlists` | period, `sort=active\|growth\|additions\|sales\|stock`, `product`, `category`, `page`, `limit` |
| GET | `/api/v1/seller/analytics/product-discovery-export` | `section=failed-searches\|product-views\|wishlists`, plus that section's filters. Returns CSV. |
| GET | `/api/v1/admin/analytics/product-overview` | Admins: the four summary figures and top insights for the platform. Period only. |
| GET | `/api/v1/admin/analytics/failed-searches` | Admins: every failed search on the platform. Same parameters as the seller route. |
| GET | `/api/v1/admin/analytics/failed-searches/export` | Admins: CSV |
| GET | `/api/v1/admin/analytics/most-viewed` | Admins: every shop's products. Same parameters as `product-views`. |
| GET | `/api/v1/admin/analytics/most-wishlisted` | Admins: every shop's products. Same parameters as `wishlists`. |
| GET | `/api/v1/admin/analytics/product-export` | Admins: CSV of one section. Same parameters as `product-discovery-export`. |
| POST | `/api/v1/search/results` | `{ keyword, filters? }`. Returns 202 whether or not the search was counted. |

The CSV files have one row per query or product, with no customer identifiers: no names, emails, hashes or ids of
customers.

### Sample responses (shortened)

`GET /api/v1/seller/analytics/failed-searches?range=30d`

```json
{
  "success": true,
  "analytics": {
    "scope": "shop",
    "retentionDays": 180,
    "limitedByRetention": false,
    "totals": {
      "searches": 6, "failed": 5, "failedRate": 83.3, "uniqueFailedQueries": 2,
      "previousSearches": 0, "previousFailed": 0, "previousFailedRate": null,
      "searchesChange": null, "failedChange": null
    },
    "mostFrequent": { "query": "smartphone zzcase", "frequency": 3 },
    "unit": "day",
    "rows": [
      {
        "query": "smartphone zzcase", "frequency": 3, "previousFrequency": 0, "growth": null,
        "uniqueSearchers": 3, "lastSearchedAt": "2026-12-22T09:14:03.000Z", "category": "Phones",
        "trend": [0, 0, 1, 2],
        "suggestions": [{ "id": "…", "title": "Galaxy Phone X" }]
      }
    ],
    "total": 2, "page": 1, "limit": 10, "pages": 1,
    "insights": [
      { "kind": "high-failed-rate", "tone": "warning", "title": "83.3% of searches found nothing",
        "detail": "5 of 6 counted searches related to your shop returned no products with the filters used." }
    ]
  }
}
```

`GET /api/v1/seller/analytics/product-views?range=30d&sort=views`

```json
{
  "success": true,
  "analytics": {
    "totals": {
      "views": 9, "uniqueViews": 8, "previousViews": 0, "previousUniqueViews": 0,
      "viewsChange": null, "uniqueChange": null, "productsViewed": 3,
      "conversion": { "rate": 12.5, "buyers": 1, "viewers": 8, "reliable": false }
    },
    "bySource": [{ "source": "search", "views": 5 }, { "source": "direct", "views": 4 }],
    "byDevice": [{ "device": "desktop", "views": 7 }, { "device": "mobile", "views": 2 }],
    "rows": [
      {
        "productId": "…", "title": "Galaxy Phone X", "image": "…", "slug": "galaxy-phone-x",
        "category": "Phones", "stock": 12, "listed": true,
        "views": 6, "uniqueViews": 6, "previousViews": 0, "growth": null,
        "wishlistActive": 2, "unitsSold": 0,
        "conversion": { "rate": 0, "buyers": 0, "viewers": 5, "reliable": false }
      }
    ],
    "settings": { "sessionMinutes": 30, "attributionDays": 7, "minConversionSample": 10 }
  }
}
```

`GET /api/v1/seller/analytics/wishlists?range=30d&sort=active`

```json
{
  "success": true,
  "analytics": {
    "totals": {
      "additions": 4, "removals": 2, "uniqueCustomers": 3, "activeEntries": 3,
      "productsWishlisted": 2, "previousAdditions": 0, "additionsChange": null
    },
    "mostWishlisted": { "productId": "…", "title": "Galaxy Phone X", "activeEntries": 2 },
    "trackingSince": "2026-12-22T09:10:41.000Z",
    "rows": [
      {
        "productId": "…", "title": "Galaxy Phone X", "stock": 12, "listed": true,
        "activeEntries": 2, "additions": 3, "removals": 1, "uniqueCustomers": 3,
        "previousAdditions": 0, "growth": null, "unitsSold": 0
      }
    ]
  }
}
```

## Performance

- Figures are computed only by aggregation pipelines in MongoDB, and only counts come back. Event rows are never
  loaded into the API's memory.
- Paging happens in the database for failed searches. For views and wishlists, it happens after grouping per product,
  which is at most the shop's product count.
- For admins, the catalogue is never loaded whole: only the products of the rows are read, and the product filter is
  left out (the category filter stays).
- Indexes:
  - `searchevents`: `{at, status}`, `{status, normalizedQuery, at}`, `{category, at}`, `{sellers, at}`.
  - `productviews`: `{seller, at}`, `{at}` (platform figures and the start of all time) and `{viewer, product, at}`,
    the last for the session check.
  - `wishlistevents`: `{seller, at}` and `{at}`.
  - `productinteractions`: a new `{product, type, at}` index for conversion.
  - Every event collection also has a TTL index on `expiresAt`.

## Tests

`backend/test/productDiscoveryAnalytics.test.ts` (23 tests). Run it with the other backend tests (`npm test` in
`backend`). It covers:
- failed and successful classification;
- zero results caused by the filters;
- an unclicked search staying successful;
- personal queries and bots not being stored;
- normalisation and the daily dedupe;
- shop relevance, and an unrelated shop seeing nothing;
- admin-only platform data, and the 401/403/400 cases, including a refused `sellerId`;
- view session dedupe, and drafts and other sellers' products not counted;
- total and unique views kept apart;
- the conversion window and its sample flag;
- wishlist add, remove and clear events, and toggle dedupe;
- active entries against additions;
- low-stock and out-of-stock insights;
- growth with an empty previous period;
- CSV files without identifiers;
- admins: views and wishlists of every shop, least-viewed sort, paging and the category filter, current entries
  against historical additions, the four summary figures, all time with nothing compared, a deleted product keeping
  its figures, platform CSV, and 401/403/400 for guests, customers, sellers and bad parameters.

The page itself was checked end to end in a browser (seeded through the real endpoints), in light and dark mode, and
on a phone.
