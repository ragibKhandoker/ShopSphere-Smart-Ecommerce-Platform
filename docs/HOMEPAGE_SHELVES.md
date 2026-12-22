# Homepage product shelves

The homepage shows six product shelves. The server works each one out from real data. No shelf is
hand-picked or made up, and nothing claims to be AI.

| Shelf | What is in it | Order |
| --- | --- | --- |
| **Flash Deals** | Products marked as a flash sale that have a real discount (`oldPrice > price`), whose deal hasn't ended (`flashSaleEndsAt` empty or in the future), that are in stock and orderable | Biggest discount first, then the soonest ending |
| **New Arrivals** | Every product in the shop: active, published, not unlisted | Newest `createdAt` first |
| **Trending Now** | Products with a trending score of at least `TRENDING_MIN_SCORE` over the last `TRENDING_DAYS`, that are in stock and orderable | Highest score first |
| **Best Sellers** | Products with delivered units in the last `BEST_SELLER_DAYS`, still in the shop | Most units first |
| **Under ৳500** | In stock and orderable, with a selling price (after discount) of ৳500 or less, ৳500 included | Cheapest first |
| **Recommended for You** | Rule-based picks from the account's own orders, wishlist, views and add-to-carts | Best fit first, then popular products |

"In the shop" means `isActive` is not false, `status` is not draft or archived, and `visibility` is not
unlisted. "Orderable" means `availability` is available and `stock > 0`.

## API

All of these are public. A signed-in shopper sends their access token, and only For You uses it.

| Method and path | What it does | Cache |
| --- | --- | --- |
| `GET /api/v1/homepage/shelves?limit=12` | All six shelves in one reply, with `limit` products each (1 to 20). Also returns `serverTime`. A shelf that failed comes back as `{ failed: true }` while the other shelves still load. | `private, no-store` |
| `GET /api/v1/homepage/:shelf?page=1&limit=24` | One shelf, a page at a time, for **View All**. `:shelf` is one of `flash-deals`, `new-arrivals`, `trending`, `best-sellers`, `under-500` or `for-you`. Returns `products`, `total`, `page`, `pages`, `scores` (Trending, Best Sellers), `basis` and `interests` (For You) and `serverTime`. | `public, max-age=30`; `for-you` is `private, no-store` |
| `POST /api/v1/homepage/events` `{ productId, type: 'view' \| 'cart' }` | Counts a product view or add-to-cart. It always answers `202`. | — |

**Validation:**
- `limit` and `page` must be whole numbers inside their range.
- An unknown shelf gets `400`.
- An event body may contain only `productId` (an ObjectId) and `type`. Anything else, such as a price, gets `400`.

**Who the shopper is** comes only from the verified access token (`optionalAuth`); a `userId` in the
query string is ignored.
- An expired token gets `401 TOKEN_EXPIRED`, so the app refreshes it and tries again.
- A missing or forged token is treated as a guest.

## How Trending is calculated

```
score = views × 1 + add-to-carts × 3 + wishlist additions × 4 + units ordered × 5
```

Everything is counted over the last `TRENDING_DAYS` days (7 by default):

- **Views and add-to-carts** come from `ProductEngagement`, a counter per product per day.
  - The product page sends `view`; the cart sends `cart` (`ShopContext.addToCart`).
  - They are counted only with **analytics consent**: the app sends `X-Analytics-Consent: granted` (see
    [COOKIE_CONSENT.md](COOKIE_CONSENT.md)).
  - Admins and sellers aren't counted.
  - A visitor counts once per product per kind of event per 30 minutes (`ProductEventSeen`, which holds keyed hashes only, never an IP address or account id).
  - Guests without a cookie are capped at 10 per network per product per 30 minutes.
  - The endpoint is rate-limited by `PRODUCT_EVENT_RATE_LIMIT`.
  - Events for products that aren't in the shop are ignored.
- **Wishlist additions** come from `Wishlist.items.addedAt`, so no extra tracking is needed.
- **Units ordered** are the order lines placed in the window, minus cancelled units. Parts that were cancelled or returned and orders whose payment failed are left out.

A product needs a score of at least `TRENDING_MIN_SCORE` (3 by default). An empty store therefore has an
empty Trending shelf rather than an invented one.

## How Best Sellers is calculated

The units of every order part (`fulfillments[]`) whose status is **delivered**:
- Each line is counted against its own seller's part. A marketplace order can be delivered by one seller and still be packing at another.
- `cancelledQuantity` is subtracted.
- Cancelled and returned parts don't count, and neither do orders with `paymentStatus: 'failed'`.

Only orders from the last `BEST_SELLER_DAYS` days (90 by default; 0 = all time) are counted, and a product
needs at least `BEST_SELLER_MIN_UNITS` units. The `sold` field and the manual `isBestSeller` flag aren't used,
because `sold` also counts orders that were never delivered. The flag remains a label in the shop.

## How For You works (rule-based)

1. **Signals.** These are the account's own:
   - orders from the last year (weight 5)
   - wishlist (4)
   - add-to-carts (3)
   - views (1), kept 90 days in `ProductInteraction`

   Each signal fades with age: `1 / (1 + age / 30 days)`.
2. **Interests.** Each signal adds its points to the product's category, half of them to the parent
   category, and to its brand. The top 5 categories and top 5 brands are kept.
3. **Candidates.** Products in the shop, in stock, in those categories (and their subcategories) or from those brands. Anything the account already **bought or saved** is left out.
4. **Score.** `3 × category fit + 1.5 × brand fit + 0.5 × rating weight`, where:
   - category fit and brand fit are each relative to the strongest interest;
   - rating weight = rating / 5 × min(1, reviews / 20).
5. **Fill up.** If there are fewer than 120 products, popular ones are added (Trending, then the newest). These also exclude bought and saved products.

A guest, or an account with no history yet, gets `basis: 'popular'`. The subtitle then says these are
popular products, not personal ones. With `basis: 'personal'`, the subtitle names the interests ("Based on
your interest in Phones and Audio").

**Privacy:**
- Views and carts are kept for For You only with analytics consent.
- Withdrawing that consent deletes the account's `ProductInteraction` history.
- The history is part of the account data download (`browsing_history.csv`) and is deleted when the account is closed.

## Flash deal end times

Admins set **Flash deal ends** on the product form. The field appears when "Flash sale" is ticked and is
saved as `Product.flashSaleEndsAt`, an ISO time, up to 5 years away.
- The shelf, the product cards and the **shop's Flash filter** (`/shop?deal=flash`, `flashSale=true`) hide a deal the moment it ends, including from the cache.
- The countdown uses the end time the server sent, adjusted by `serverTime`, so a wrong device clock doesn't matter.
- When a deal ends, the product only leaves Flash Deals. **Its price doesn't change by itself.** The admin removes the discount when they want to.
- The seed gives every demo flash deal an end 1 to 4 days after it runs.

## Caching

- Shared shelves and the Trending and Best Sellers rankings are kept in each server's memory for `HOMEPAGE_CACHE_SECONDS` (60 by default; 0 = off).
- A failed load isn't kept.
- For You is cached **per account id** only and is never shared, and the shelves reply is `private, no-store`. One shopper's recommendations can therefore never be served to another.
- After a sign-in or sign-out, the app loads the shelves again.

## Indexes

| Collection | Index | For |
| --- | --- | --- |
| products | `{ isFlashSale: 1, flashSaleEndsAt: 1 }` | Flash Deals |
| products | existing `{ createdAt: -1, _id: -1 }` and `{ price: 1, _id: 1 }` | New Arrivals, Under ৳500 |
| productengagements | `{ product: 1, day: 1 }` unique, `{ day: 1 }`, TTL `expiresAt` (60 days) | Trending counters |
| producteventseens | `{ key: 1 }` unique, `{ network: 1 }`, TTL `at` (30 minutes) | Counting once per visitor |
| productinteractions | `{ user: 1, at: -1 }`, TTL `at` (90 days) | For You |
| wishlists | `{ 'items.addedAt': 1 }` | Trending's wishlist additions |
| orders | `{ createdAt: -1 }` | Trending and Best Sellers windows |

There is no N+1:
- Every shelf is one aggregate or find, plus one `$in` lookup for the cards.
- The six shelves load in parallel.
- Rankings are worked out once per cache period.

## Settings (backend `.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRENDING_DAYS` | 7 | Days Trending looks back over |
| `TRENDING_MIN_SCORE` | 3 | Lowest score shown in Trending |
| `BEST_SELLER_DAYS` | 90 | Days of delivered orders counted; 0 = all time |
| `BEST_SELLER_MIN_UNITS` | 1 | Units a best seller needs |
| `HOMEPAGE_CACHE_SECONDS` | 60 | In-memory cache; 0 = off |
| `PRODUCT_EVENT_RATE_LIMIT` | 300 | Product events per IP per 15 minutes |

The frontend needs no new settings.

## Frontend

- `hooks/useHomepageShelves.ts` loads the shelves. `components/shelves/` holds:
  - `HomepageShelves` and `ProductShelf`
  - `ProductCarousel`: arrows on desktop, swipe with scroll-snap on touch screens
  - `DealCountdown`, `ShelfSkeleton` and `ShelfEmptyState`
- Cards are the shop's own `ProductCard`, with the same add-to-cart and wishlist heart, and a shelf badge.
- **View All:**
  - Flash Deals → `/shop?deal=flash&sort=discount&stock=in_stock`
  - New Arrivals → `/shop?sort=newest`
  - Under ৳500 → `/shop?max=500&stock=in_stock&sort=price_asc`
  - Trending, Best Sellers and For You → `/collections/:slug` (`pages/CollectionPage.tsx`, paged)
- Prices in the cart are only a snapshot. Checkout prices every line from the server.

## Tests

`backend/test/homepage.test.ts` (in-memory MongoDB) covers:
- every shelf's rules;
- deals that end, including from the cache;
- the shop's Flash filter;
- event consent, dedupe and the per-network cap;
- the Trending formula and window;
- delivered-only Best Sellers per seller part;
- personal and guest For You, and that accounts don't leak into each other through the cache;
- forged and expired tokens;
- consent withdrawal;
- validation;
- paging without duplicates;
- a failing shelf not breaking the others.
