# Seller stores: `/store/:slug`

Every approved seller has a public store: banner, logo, details, statistics, products, categories, reviews and
contact details. Customers can follow it and review what they bought from it.

The shop itself is `User.seller`. A seller's shop is made, with an address from its name, when they sign up, and can
be opened by customers once an admin approves it. Suspended, rejected and deactivated sellers answer
`404 STORE_NOT_FOUND`, like an address that doesn't exist.

## Statistics

Counted from the data itself (`backend/src/services/storeStats.ts`). Nothing is stored in the shop, so there is
nothing a seller could edit.

| | Counted from |
| --- | --- |
| Products | The seller's products listed in the shop now: no drafts, archived, unlisted or hidden ones |
| Items sold | Units of the seller's lines in orders that are **delivered and paid**. Cancelled, refunded and unpaid orders don't count |
| Rating, reviews | Reviews of the seller's products: the average with one decimal |
| Followers | `StoreFollow` documents |
| Views | Visits, see below |

The public numbers are kept in memory for a minute (`STORE_STATS_CACHE_SECONDS`); followers are always exact.
"Units sold" in the Seller Center's overview also includes orders still on their way.

## Visits

The page sends `POST /api/v1/stores/:slug/view` once it is open. One visitor counts once per store in half an hour,
however often they reload. The seller's own visits don't count.
Visits count only with analytics consent: the request must carry `X-Analytics-Consent: granted`, which the frontend
adds once the visitor allowed analytics (docs/COOKIE_CONSENT.md). Without it the endpoint still answers, and counts nothing.

- Signed in: recognised by account. Guests: by a random id in a signed, httpOnly cookie (`ss_guest`).
- `StoreVisit` keeps only keyed hashes, never an account id or IP address, and MongoDB deletes it after 30 minutes.
- `StoreDailyViews` keeps one number per store and day (Bangladesh time).
- At most 30 guests of one network count per store in half an hour, so deleting cookies doesn't help much.

## Following

Needs an account; a guest who presses Follow signs in first and comes back to the store. A unique index on user and
seller makes following twice impossible. Sellers can't follow their own store.

## Reviews

A customer can review a **seller's** product after an order of it was delivered and paid, from that order's page: one
review per product, which they can change or delete. The product's own `rating` and `reviews` are updated with it.
Reviews are public with a shortened name ("Rahim A.").

ShopSphere's own products have no seller and can't be reviewed; they keep the rating they were added with.

## The address (slug)

Made from the shop's name at sign-up, and changed under Seller Center → Shop settings. 3–60 letters (of any language),
numbers and single dashes. Old addresses (the last 10) lead to the new one and stay reserved for that shop. Renaming
the shop doesn't change its address.

## API

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/v1/stores/:slug` | The store. `slug` in the reply is the current address |
| GET | `/api/v1/stores/:slug/stats` | The statistics |
| GET | `/api/v1/stores/:slug/products` | `search` and the [product filters](PRODUCT_FILTERS.md); featured ones first |
| GET | `/api/v1/stores/:slug/reviews` | `page`, `limit`, `rating` (1–5). `summary` is about all of them |
| GET, POST, DELETE | `/api/v1/stores/:slug/follow` | 🔒 Reads, follows, unfollows → `{ following, followers }` |
| POST | `/api/v1/stores/:slug/view` | Counts a visit. Needs `X-Requested-With`. Always `202` |
| GET | `/api/v1/reviews/mine?productIds=a,b` | 🔒 Own reviews of these products |
| PUT | `/api/v1/reviews` | 🔒 `{ productId, rating, comment? }`: adds or changes the review |
| DELETE | `/api/v1/reviews/:productId` | 🔒 Deletes it |
| PUT | `/api/v1/seller/shop` | 🔒 Seller: name, business type, description, and `slug`, `category`, `location`, `contactEmail`, `contactPhone`. These last ones stay as they are when left out |
| PUT, DELETE | `/api/v1/seller/shop/photos/:photo` | 🔒 Seller: `logo` or `banner`, multipart with one file in `images` |
| GET | `/api/v1/seller/shop/stats` | 🔒 Seller: the statistics now, with views today and in 30 days, and new followers |

Error codes: `STORE_NOT_FOUND` 404, `STORE_URL_TAKEN` 409, `SHOP_NAME_TAKEN` 409, `OWN_STORE` 403,
`NOT_PURCHASED` 403.

The seller always comes from the access token, so nobody can change another seller's store. Photos are checked by
their real content, stored like product photos, and the replaced file is deleted.

## Tests

```bash
cd backend
node --test --experimental-test-module-mocks test/stores.test.ts
```
