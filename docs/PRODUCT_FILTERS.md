# Product filters and sorting

The shop (`/shop`) and every category page (`/category/...`) share one filter panel, one set of sort orders
and one service. The database does the filtering, sorting, counting and paging.

| Part | Where |
| --- | --- |
| Filters, sorting, counts | `backend/src/services/productListing.ts` |
| Accepted parameters | `filterFields` in `backend/src/validators/productValidator.ts` |
| Types | `ProductFilters`, `ProductFacets`, `ProductSort` in `shared/src/product.ts` |
| Page body: panel, toolbar, chips, grid | `frontend/src/components/filters/ProductBrowser.tsx` |
| URL ↔ filters, labels | `frontend/src/utils/productFilters.ts` |

## API

`GET /api/v1/products` and `GET /api/v1/categories/slug/:slug/products` (or `/:id/products`) take:

| Parameter | Values |
| --- | --- |
| `category` | Slugs: `phones,audio`. Sub-categories are included. On a category page it narrows the page down |
| `brand` | `brand=Apple&brand=Samsung` or `brand=Apple,Samsung`; capitals don't matter |
| `minPrice`, `maxPrice` | Numbers from 0; the limits are included |
| `rating` | 0 to 5: this many stars or more |
| `stock` | `in_stock`, `low_stock`, `out_of_stock` (several with commas). `inStock=true` still works |
| `deal` | `sale`, `flash`, `featured`, `best`, `new` (several with commas) |
| `sort` | See below |
| `page`, `limit` | `limit` is at most 100 |

`/api/v1/products` also takes `search`, and `facets=true` to get the panel's options with the products (the category
endpoints always send them).

```
GET /api/v1/products?brand=Samsung,Apple&category=electronics&minPrice=1000&maxPrice=50000&rating=4&stock=in_stock&deal=sale&sort=price_asc&page=1&limit=12&facets=true
→ { products, total, page, pages, limit, facets: { brands, categories, price, ratings, stock, deals } }
```

A wrong value answers `400 INVALID_QUERY` and names the parameter. Unknown parameters are ignored.

### Rules

- Values of one filter are alternatives (OR); different filters must all match (AND).
- Each option is counted with the other filters applied but not its own, so the count is what choosing it shows.
- `in_stock`: quantity above 0 and on sale now. `low_stock`: the part of those at or below the product's own
  `lowStockThreshold` (5 when it has none). `out_of_stock`: quantity 0.
- `sale`: `oldPrice` above `price`. The other deals are the labels admins set on the product form.

### Sort orders

| `sort` | Order |
| --- | --- |
| `relevance` (default) | With a search: best match ([what matches](SEARCH.md#what-matches)). Without: most reviewed in the shop, most sold on a category page |
| `price_asc`, `price_desc` | What the customer pays |
| `newest` | Date added |
| `popular` | Quantity sold |
| `rating` | Average rating, then number of reviews |
| `discount` | Percentage off, then quantity sold |

`sortBy` + `sortOrder` (`price`, `newest`, `popularity`, `rating`) still work and win over `sort`.

## Pages

Choices are kept in the URL, so links can be shared and Back, Forward and reload work:
`/shop?q=phone&category=phones&brand=Apple&min=1000&max=50000&rating=4&stock=in_stock&deal=sale&sort=price_asc&page=2`.
Values that make no sense are left out. Changing a filter or the order goes back to page 1.

On a desktop each choice applies at once. Up to 1024px wide, a **Filters** button opens a panel where choices are
applied together.

## Database

No fields were added. `models/Product.js` has an index for each order of the shop: price, sold, reviews, rating and
date added. The server creates them when it starts. Relevance with a search, and discount, are worked out per
matching product, so they have no index.

## Tests

```bash
cd backend
node --test --experimental-test-module-mocks test/productFilters.test.ts
```
