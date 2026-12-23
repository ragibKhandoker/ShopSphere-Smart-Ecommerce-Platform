# Brands

Admins keep a list of brands. Every active brand has a page at `/brand/<slug>` with all its products, and
`/brands` lists them all.

## Data

`brands` collection (`backend/src/models/Brand.ts`):

| Field | Notes |
| --- | --- |
| `name` | Up to 40 characters |
| `nameKey` | The name in lower case, unique: "Samsung" and "SAMSUNG" can't both exist |
| `slug` | Unique; made from the name when left out. `search` is reserved |
| `description`, `website` | Optional |
| `logo`, `banner` | `{ secure_url, public_id, provider }`, stored like product photos (Cloudinary, or the server's own folder) |
| `isActive` | Off: no page and not in the lists |
| `createdAt`, `updatedAt` | |

Products point to their brand with `brandId` (`null`: none) and keep its name in `brand`, which search, filters and
cards read. Indexes on `products`: `brandId` together with the default order, the newest order and the price.

## Rules

- **A product has one brand or none.** Admins may choose any brand, sellers only active ones.
- **Renaming** a brand renames it on its products. The slug stays, unless it is changed by hand; then old links stop working.
- **Deactivating** hides the brand's page and its place in the lists. Its products stay on sale and keep showing the name.
- **Deleting** a brand that has products is refused (`409 BRAND_HAS_PRODUCTS`) until the admin says whether they move to
  another brand or stay without one. Products are never deleted.
- Every change is in the audit log (`brand.created`, `brand.updated`, `brand.status_changed`, `brand.deleted`).

## Products from before the brand list

They carry only a name. Nothing is changed when the server starts. Link them in one of two ways:

```bash
cd backend
npm run create-brands -- --dry-run   # show the names and how many products each has
npm run create-brands                # add a brand for each name and link its products; can run again
```

or add the brand at `/admin/brands`: products that already carry its name (in any capitals) are linked at once.
Until then such a product works as before and its brand name opens a search.

## API

Public; only active brands, anything else is `404 BRAND_NOT_FOUND`:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/brands?search=&page=&limit=` | Brands by name with `productCount`; 24 a page |
| `GET /api/v1/brands/search?q=&limit=` | Names to choose from |
| `GET /api/v1/brands/:slug` | One brand |
| `GET /api/v1/brands/:slug/products` | Its products, 12 a page. Filters, orders and `facets` as in [PRODUCT_FILTERS.md](PRODUCT_FILTERS.md) |

Admin only:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/brands?search=&status=&page=&limit=` | All brands (`status`: `all`, `active`, `inactive`) |
| `GET /api/v1/admin/brands/:id` | One brand |
| `POST /api/v1/brands` | Create |
| `PUT /api/v1/brands/:id` | Change; only the fields sent |
| `PATCH /api/v1/brands/:id/status` | `{ "isActive": false }` |
| `DELETE /api/v1/brands/:id` | With products: `?moveProductsTo=<brand id>` or `?removeFromProducts=true` |

`POST` and `PUT` take JSON, or `multipart/form-data` with the fields as JSON in `data` and files in `logo` and `banner`
(JPG, PNG or WEBP, up to `MAX_IMAGE_SIZE_MB`). `"logo": ""` removes the logo.

Product endpoints take `brandId` (an id, or `null` for no brand). `GET /api/v1/products/:id` also returns `brandPage`
(`{ name, slug, logo }`, or `null` when the brand has no page).

## Pages

| Address | Who | What |
| --- | --- | --- |
| `/brands?q=&page=` | Everyone | All brands, with search |
| `/brand/:slug` | Everyone | The brand and its products; filters, order and page stay in the URL |
| `/admin/brands`, `/admin/brands/new`, `/admin/brands/:id/edit` | Admins | Managing brands |

A brand's page sets its own title, description, canonical link and Open Graph tags (`hooks/useSeo.ts`, [SEO.md](SEO.md)). An unknown brand
shows "Brand not found" with `noindex`: the app itself is always answered with 200, the API with 404.

## Settings

`BRAND_WRITE_RATE_LIMIT` (optional, default 120): changes per 15 minutes from one IP address.

Tests: `backend/test/brands.test.ts`.
