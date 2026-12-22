# Wishlist

Each signed-in user has one wishlist, stored in MongoDB, so it is the same on every device and is still there
after signing out. Page: `/wishlist`.

## How it works

- One `Wishlist` document per user: `userId` (unique) and `items: [{ productId, addedAt }]`, at most 500 products.
  A product can't be in it twice, even when two requests arrive together.
- The user always comes from the access token. A user id sent by the client is never read.
- Guests are asked to sign in or register when they press a heart. The product they wanted is saved after
  signing in, and they return to the same page.
- Older versions of the site kept the wishlist in the browser (`ss_wishlist`). That list is merged into the first
  customer account that signs in on that browser, then removed.
- Prices and stock are read live from the product, never copied into the wishlist.
- A deleted product disappears from every wishlist. A product that is only off sale (draft, archived, shop not
  approved) stays, marked `unavailable`, and only its name, brand and photo are returned.
- Adding to the cart keeps the product in the wishlist. The cart itself lives in the browser; the server checks
  stock again when the order is placed.

## API

Every route needs `Authorization: Bearer <access token>`.

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/v1/wishlist` | One page of products. Query: `sortBy`, `sortOrder`, `page`, `limit` (default 12, at most 100) |
| GET | `/api/v1/wishlist/ids` | Every saved product id and the count, for the hearts and the badge |
| GET | `/api/v1/wishlist/count` | `{ count }` |
| GET | `/api/v1/wishlist/check/:productId` | `{ saved }` |
| POST | `/api/v1/wishlist/add` | Body `{ productId }`. 201 when added, 200 when it was saved already |
| POST | `/api/v1/wishlist/merge` | Body `{ productIds }`. Skips ids that are invalid, saved already or not on sale |
| DELETE | `/api/v1/wishlist/remove/:productId` | Also succeeds when the product isn't there |
| DELETE | `/api/v1/wishlist/clear` | Removes everything |

`sortBy` is `addedAt` (default), `name`, `price`, `discount` or `rating`; `sortOrder` is `asc` or `desc`.
Products that are off sale have no price or rating and come last in those orders.

Each item has a `status`: `available`, `out_of_stock`, `coming_soon`, `discontinued` or `unavailable`. Only
`available` products can go into the cart. `priceDrop` (cheaper since it was saved) and `lowStock` are behind the
"Price Dropped!" and "Only 3 Left!" tags ([CUSTOMER_ALERTS.md](CUSTOMER_ALERTS.md)).

| Error code | Status | Meaning |
| --- | --- | --- |
| `INVALID_PRODUCT_ID` | 400 | Not a product id |
| `INVALID_QUERY` | 400 | Unknown `sortBy` or `sortOrder`, or a `page` / `limit` that isn't a whole number from 1 |
| `PRODUCT_NOT_FOUND` | 404 | The product doesn't exist or isn't on sale |
| `WISHLIST_FULL` | 409 | 500 products are saved already |

Changes are limited to 300 per 15 minutes (`WISHLIST_WRITE_RATE_LIMIT` in `backend/.env`).
