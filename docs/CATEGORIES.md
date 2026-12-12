# Categories

Categories live in the database and can be nested up to 4 levels (`MAX_CATEGORY_LEVELS` in
`backend/src/models/Category.js`). The navbar menu, category pages, shop filter and product forms all read
them from the API.

## How it works

- A product is in one category, at any level: `categoryId`, with that category's slug kept in `category`.
  A category's page and product count include the products of its visible sub-categories.
- Slugs are unique across the whole store. The page of a category is `/category/<parent>/<slug>`; the last
  part finds the category, and any other address for it redirects to the full one.
- Changing a slug changes the link of the category and everything below it. Links to the old slug stop working.
- An inactive category disappears from the menus together with everything below it, and its page shows
  "Category not found". Its products can still be found in the shop and in search.
- A category with sub-categories can't be deleted. One with products can only be deleted by moving the
  products to another category.

## Managing them

Sign in as an admin and open **Store admin → Categories** (`/admin/categories`).

Products saved before this feature only have a category slug. The server fills in their `categoryId` when it starts.

A store that still has the ten flat demo categories can group them (Smartphones, Laptops and Audio under
Electronics; Shoes, Bags and Watches under Fashion):

```bash
cd backend
npm run organize-categories
```

## API

### Public: active categories only

| Method | Endpoint | Returns |
| --- | --- | --- |
| GET | `/api/categories` | Flat array, parents before their children |
| GET | `/api/categories/tree` | `{ categories }`, each with `children` |
| GET | `/api/categories/slug/:slug`, `/api/categories/:id` | `{ category, breadcrumbs, children }` |
| GET | `/api/categories/:id/children` | Sub-categories |
| GET | `/api/categories/slug/:slug/products`, `/api/categories/:id/products` | `{ products, total, page, pages, limit, facets }` |

Product list query: `page`, `limit`, `minPrice`, `maxPrice`, `brand` (repeatable), `rating`, `inStock=true`,
`sortBy` (`price`, `newest`, `popularity`, `rating`), `sortOrder` (`asc`, `desc`). A wrong value answers
`400 INVALID_QUERY`.

### Admin

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/admin/categories`, `/api/admin/categories/:id` | Hidden ones too, with counts |
| POST | `/api/categories` | JSON, or multipart with `data` (JSON) and `images` (one file) |
| PUT | `/api/categories/:id` | Only the fields sent change; `image: ""` removes the picture |
| PATCH | `/api/categories/:id/status` | `{ "isActive": false }` |
| DELETE | `/api/categories/:id?moveProductsTo=<id>` | `409 CATEGORY_HAS_CHILDREN` or `409 CATEGORY_HAS_PRODUCTS` when blocked |

Fields: `name`, `slug`, `description`, `parentId`, `displayOrder`, `isActive`, `seoTitle`, `seoDescription`.
Without a `slug`, a free one is made from the name. Problems with a field come back in `errors`.

Pictures follow the same rules and storage as product photos: see [PRODUCTS.md](PRODUCTS.md).
