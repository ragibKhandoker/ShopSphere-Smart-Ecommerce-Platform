# Product recommendations

The product page shows three recommendation sections under the product's details:

1. **Frequently Bought Together.** The product, its companions, a running total and one button that adds the chosen items to the cart.
2. **Similar Products.** A row of cards that look like the shop's own.
3. **Customers Also Bought.** Shown only when real customers are behind it.

Everything is plain rules over the store's own orders and product data. There is no machine learning, and no score is presented as accuracy.

## API

All endpoints are public, like the products themselves. `:productId` must be an ObjectId (otherwise `400`). The product must be in the shop: active and not a draft or archived. Unlisted products count, because they still open by link. Otherwise the reply is `404 PRODUCT_NOT_FOUND`.

| Method and path | What it returns |
| --- | --- |
| `GET /api/v1/recommendations/:productId?limit=12` | All three sections in one reply. A product appears in **one section only** and never in its own recommendations. The product page uses this one. |
| `GET /api/v1/recommendations/:productId/frequently-bought-together` | `{ product, items, basis }` |
| `GET /api/v1/recommendations/:productId/similar?limit=8` | `{ items }` |
| `GET /api/v1/recommendations/:productId/customers-also-bought?limit=8` | `{ items }` |
| `POST /api/v1/recommendations/cart-check` `{ productIds: [...] }` (1 to 10) | The products as they are now, with price and stock from the database, and whether each can be ordered |

The GET endpoints send `Cache-Control: public, max-age=60`, and `cart-check` sends `no-store`.

Each recommended item looks like this:

```json
{
  "product": { "id": "…", "title": "True Wireless Earbuds Pro", "price": 3490, "oldPrice": 4990, "discount": 30, "stock": 50, "availability": "available", "…": "…" },
  "score": 3,
  "count": 3,
  "basis": "history",
  "reason": "Bought together in 3 orders"
}
```

- **`score`**: 0 to 100 for Similar Products; the order or customer count for the other two sections.
- **`reason`**: in words, for example `Also in Smartphones · Same brand · Similar price`.
- **`basis`** (Frequently Bought Together):
  - `history`: every companion comes from real orders.
  - `related`: none do.
  - `mixed`: some do.

`cart-check` answers like this:

```json
{ "items": [
  { "productId": "…", "product": { "price": 3490, "stock": 50, "…": "…" }, "orderable": true },
  { "productId": "…", "product": { "…": "…" }, "orderable": false, "problem": "Out of stock" },
  { "productId": "…", "product": null, "orderable": false, "problem": "This product is no longer available" }
] }
```

## Aggregation logic

**Which order lines count** (`liveLines`):
- The order isn't `cancelled`, and its payment isn't `failed`.
- The line's own part (the fulfillment of its seller) isn't cancelled or returned.
- `quantity − cancelledQuantity > 0`.

**Frequently Bought Together** (`coPurchases`):
1. `$match` orders that contain the product. This uses the `{ 'items.product': 1 }` index.
2. Keep only the order lines that count, as above.
3. Group by order and product, so the same product twice in one order counts once.
4. Keep the orders where the viewed product's own line counts.
5. Unwind, drop the viewed product, and count the orders per companion.
6. Sort by order count. Keep companions with at least `FBT_MIN_ORDERS` orders (2 by default).

**Customers Also Bought** (`alsoBoughtByCustomers`):
1. Find the customers who bought the product: the 500 most recent.
2. Take every order line of theirs that counts, in any order, apart from this product.
3. Count the distinct customers per product. Keep products with at least `ALSO_BOUGHT_MIN_CUSTOMERS` customers.

## Scoring

### Similar Products (weights in `SIMILAR_WEIGHTS`)

| Signal | Default | How it is measured |
| --- | --- | --- |
| category | 30 | Same main category (department), for example both Electronics |
| subcategory | 20 | Same exact category, for example both Smartphones |
| tags | 20 | Tags in common (Jaccard) |
| price | 10 | 1 at the same price, falling to 0 at three times (or a third of) the price, on a log scale |
| brand | 10 | Same brand |
| attributes | 10 | Words in common in the title and highlights (Jaccard, short and common words left out) |

- The score is out of 100: the weighted sum divided by the sum of the weights.
- Products scoring below `SIMILAR_MIN_SCORE` (25 by default) aren't shown.
- Products that can be bought come before sold-out ones. Then products are ordered by score, and ties go to the better rated product with more reviews.
- Candidates come from one query: the same department, a shared tag or the same brand, at most 300.

### Frequently Bought Together without enough orders

The section is never empty just because there is no order history. Order-based companions come first, and up to 3 companions are shown in total. The rest is filled with related products that **go with** the product: not more of the same thing, but what is bought around it.

| Signal | Points |
| --- | --- |
| Shared tags | 40 × Jaccard |
| Same brand, another category | +25 |
| Sibling category (same department, another category) | +20 |
| Same category | +5 |
| At most 60% of the price (accessory-like) | +15 |
| More expensive than the product | −15 |

The minimum score is 20. These companions are always marked `basis: 'related'` with their reason. When none come from orders, the section is titled **"Goes Well Together"** and says there aren't enough orders yet, so it is never presented as "bought together". Companions must be in the shop, in stock and orderable.

## Adding to the cart

The cart lives in the browser (`ShopContext`, `localStorage`); checkout prices every line again on the server. **Add selected items to cart** works like this:

1. It sends the chosen ids to `cart-check`. Prices and stock come from the database, never from the page.
2. It adds the orderable products with the server's prices through `addItemsToCart`, one of each:
   - A product that is **already in the cart isn't added again**.
   - The cart count updates at once, and a single toast says what happened, e.g. "Added 3 items to cart (1 already in your cart)".
3. Products that can't be added are unticked, shown as unavailable, and named with the reason, e.g. "Studio Monitor Wired Headphones: Out of stock. It wasn't added". A changed price is also shown.
4. The total is the sum of the chosen products' current prices. "Includes ৳X off" only adds up the products' **own** discounts (`oldPrice − price`). There is **no bundle discount**.

The store has no product variants, so each product is one cart line.

## Caching

- The **rankings** (ids, scores, reasons) are cached in memory per product for `RECOMMENDATION_CACHE_SECONDS` (300 by default; 0 = off). A failed calculation isn't kept.
- The cache is cleared when an order is placed and when a product is updated or deleted.
- The **products** are read fresh on every request with one `$in` query, filtered by the current rules. A product that just sold out or was hidden disappears at once, and prices are always current.
- There is no N+1. Each section is one aggregate or find plus one lookup, and the page gets all sections in one request.

## Indexes

| Collection | Index | For |
| --- | --- | --- |
| orders | `{ 'items.product': 1 }` (new) | The orders a product is in |
| orders | `{ user: 1, createdAt: -1 }` (existing) | A customer's orders (Customers Also Bought) |
| products | `{ categoryId: 1, … }`, `{ tags: 1 }` (existing) | Candidates for Similar and companions |

## Settings (backend `.env`, all optional)

| Variable | Default |
| --- | --- |
| `FBT_MIN_ORDERS` | 2 |
| `ALSO_BOUGHT_MIN_CUSTOMERS` | 2 |
| `SIMILAR_WEIGHTS` | `category=30,subcategory=20,tags=20,price=10,brand=10,attributes=10` |
| `SIMILAR_MIN_SCORE` | 25 |
| `RECOMMENDATION_CACHE_SECONDS` | 300 |

## Frontend

- **`pages/ProductPage.jsx`** shows the sections in this order: product information and photos, then details, then Frequently Bought Together, then Similar Products, then Customers Also Bought. The old "More in category" row was replaced by Similar Products, which keeps a "More in …" link.
- **Components** in `components/recommendations/`:
  - `ProductRecommendations` (one request, through `hooks/useRecommendations.ts`)
  - `FrequentlyBoughtTogether`
  - `RecommendationSection`, which reuses the shop's `ProductCard`, the homepage carousel, the skeleton and the empty state
- **Styles** are in `styles/recommendations.css`, with dark mode. On phones, Frequently Bought Together becomes a list.

## Known limitations

- **Customers Also Viewed** isn't shown yet. The data exists (`ProductInteraction`, with analytics consent), and the service is built so it can be added as one more ranking.
- Rankings are cached per server. Behind several servers, each one works them out on its own, for up to 5 minutes.
- "Complementary" is worked out from categories, brands, tags and price. A store that wants exact pairings (this case with this phone) would need a field to name them.
- The demo data has few multi-item orders. Until real orders accumulate, most products show the honestly labelled related companions.
