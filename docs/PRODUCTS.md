# Product management and product photos

Admins add and edit products at **`/admin/products`** (Store admin → Products in the account
sidebar). Approved sellers keep their own Seller Center form (`/seller/products`), which uses
a photo link instead of uploads.

- [How photos are stored](#how-photos-are-stored)
- [Cloudinary setup](#cloudinary-setup)
- [Environment variables](#environment-variables)
- [Product fields (MongoDB)](#product-fields-mongodb)
- [API](#api)
- [Error codes](#error-codes)
- [Production](#production)
- [Tests](#tests)

## How photos are stored

1. The browser sends the product as `multipart/form-data`. The product fields go as JSON in a
   `data` field and the photos as `images` files. Upload progress is shown while it sends.
2. **Multer** receives the files: at most `MAX_PRODUCT_IMAGES` files of `MAX_IMAGE_SIZE_MB` each,
   JPG / PNG / WEBP only. With Cloudinary, files are kept in memory. With
   `IMAGE_STORAGE_PROVIDER=local`, Multer's DiskStorage writes them to a temporary folder under
   random names. They are read back and the temp files are deleted right away.
3. Every file's **real bytes** are checked: the type comes from the file signature, not the name
   or Content-Type. Duplicates and oversized dimensions are refused. Each photo is then opened completely: a damaged
   or half-downloaded one is refused (`400 BROKEN_IMAGE`) before anything is stored.
4. Photos are uploaded to **Cloudinary** (folder `products/`). Each one is shrunk to at most
   1600 px, converted to WEBP and compressed. The shop then asks Cloudinary for the size it
   needs (`c_limit,w_…,f_auto,q_auto`).
5. **Fallback:** if Cloudinary fails or isn't configured and `ENABLE_LOCAL_FALLBACK=true`, the
   photo is saved in `LOCAL_UPLOAD_DIR` under a new random name (`<uuid>.webp`; older ones may be `.png` or `.jpg`),
   upright, at most 1600 px, as a new WEBP without the original's EXIF data (GPS position, camera). It is
   served at `/api/uploads/products/<file>`. This is never silent: the server logs a warning,
   the response carries `storage.warning`, and the admin sees it in the success message. Each
   photo records its `provider` (`cloudinary`, `local`, or `external` for photo links).
6. If any photo fails, the ones already uploaded are deleted and nothing is saved. If both
   Cloudinary and the disk fail, the answer is `503 STORAGE_UNAVAILABLE`.

**Editing is safe.** The steps run in this order:

1. Check the request.
2. Upload the new photos.
3. Save the product.
4. Only then delete the photos it no longer uses.

If saving fails (database error, or another admin saved first: `409 EDIT_CONFLICT`), the new
uploads are deleted and the old photos stay as they were.

**Deleting never breaks other pages.** A photo is not deleted while another product or a past
order still shows it (orders keep the photo URL). A failed deletion is logged and never undoes
the saved product. Photo links (`external`) are never deleted.

## Cloudinary setup

1. Create a free account at <https://cloudinary.com>.
2. In the Console, open **Settings → API Keys** (or the dashboard's "Product environment
   credentials"). Copy the **Cloud name**, **API Key** and **API Secret**.
3. Put them in `backend/.env`. Never put them in the frontend, and never commit `.env`:
   ```env
   CLOUDINARY_CLOUD_NAME=your-cloud-name
   CLOUDINARY_API_KEY=123456789012345
   CLOUDINARY_API_SECRET=your-api-secret
   ```
   (Or use the single `CLOUDINARY_URL=cloudinary://KEY:SECRET@CLOUD` instead.)
4. Restart the backend. Without the keys, it prints a warning on startup saying where photos
   will go instead.
5. Add a product with photos. It appears in Cloudinary under **Media Library → products**.

## Environment variables

`backend/.env` (see `backend/.env.example`):

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | – | Cloudinary account. The secret stays on the server. |
| `CLOUDINARY_URL` | – | Alternative to the three above |
| `CLOUDINARY_FOLDER` | `products` | Cloudinary folder |
| `IMAGE_STORAGE_PROVIDER` | `cloudinary` | `cloudinary`, or `local` to always use the server's disk |
| `ENABLE_LOCAL_FALLBACK` | `true` | With Cloudinary: use the disk when Cloudinary fails or isn't set up. `false`: fail instead (`502` / `503`). |
| `LOCAL_UPLOAD_DIR` | `uploads/products` | Relative to `backend/`, or an absolute path |
| `MAX_PRODUCT_IMAGES` | `5` | Photos per product (max 20) |
| `MAX_IMAGE_SIZE_MB` | `5` | Per photo |
| `PRODUCT_WRITE_RATE_LIMIT` | `120` | Product create / edit / delete requests per IP per 15 min |

The frontend needs nothing new. It reads the limits from `GET /api/v1/admin/product-settings`.

## Product fields (MongoDB)

All existing fields are unchanged; the new ones are optional with defaults, so old products
keep working (a product without `images` shows its old `image` as a one-photo gallery, with
the id `legacy`).

| Field | Type | Notes |
| ----- | ---- | ----- |
| `title` | String | Product name (unchanged) |
| `slug` | String | **New.** Unique, made from the name when created (`premium-cotton-t-shirt`, then `…-a1b2c3`) |
| `sku` | String | **New.** Upper case, unique when set (sparse index) |
| `shortDescription` | String | **New.** ≤ 300 |
| `description` | String | Required (≥ 10 characters) on the admin form |
| `brandId`, `brand` | ObjectId, String | The brand and its name; `null` and `''` for none ([BRANDS.md](BRANDS.md)) |
| `category` | String | A category slug |
| `categoryId` | ObjectId | The category or sub-category it is in: see [CATEGORIES.md](CATEGORIES.md) |
| `subcategory` | String | Free text ≤ 60. No longer used by the admin form |
| `price` | Number | What the customer pays (the discount price, if any) |
| `oldPrice` | Number | The regular price when discounted (shown crossed out) |
| `costPrice` | Number | **New.** Admin only: `select: false`, never sent to the shop or sellers |
| `stock` | Number | ≥ 0 |
| `lowStockThreshold` | Number | **New.** Default 5 |
| `availability` | `available` \| `coming_soon` \| `discontinued` | **New.** Only `available` can be ordered |
| `images[]` | `{ public_id, secure_url, provider, width, height, format, bytes, isPrimary, order }` | **New.** Exactly one `isPrimary`, `order` 0…n-1 (enforced on save) |
| `image` | String | Kept in step with the primary photo (cards, cart and orders use it). Required unless draft / archived. |
| `tags` | [String] | **New.** Lower case, ≤ 20 |
| `isFeatured` | Boolean | **New.** (`isFlashSale`, `isBestSeller`, `isNewArrival` unchanged) |
| `status` | `active` \| `draft` \| `archived` | **New.** Only `active` products are in the shop |
| `visibility` | `public` \| `unlisted` | **New.** Unlisted: reachable by link, not listed or searchable |
| `createdAt`, `updatedAt` | Date | Unchanged (timestamps) |

Virtuals in every response: `discount` (%, 0–99: 0 when it is under half a percent), `regularPrice`, `discountPrice` (null when not
discounted), `stockStatus` (`in_stock` / `low_stock` / `out_of_stock`).

New indexes: `slug` (unique, sparse), `sku` (unique, sparse), `tags`, `{ status, createdAt }`,
`images.public_id`. Mongoose creates them on startup. They don't conflict with existing data.

## API

All write endpoints need `Authorization: Bearer <access token>` (see
[AUTHENTICATION.md](AUTHENTICATION.md)). Customers get `403`, signed-out users `401`.
**Photo uploads (multipart) are for admins only.** Approved sellers may still create and edit
their own products with JSON and a photo link (`image`), as before; admin-only fields
(`costPrice`, `isFeatured`, `status`, `visibility`, promotions) are refused with `400 VALIDATION_ERROR` when a seller sends them.

### `POST /api/v1/products`: create

`multipart/form-data`:

| Part | Content |
| ---- | ------- |
| `data` | JSON text with the product fields below |
| `images` | 0–`MAX_PRODUCT_IMAGES` files (JPG / PNG / WEBP, ≤ `MAX_IMAGE_SIZE_MB` each) |

`data` fields: `title`\*, `description`\* (admin), `brandId` (or `null`), `category`\* (slug), `regularPrice`\*,
`discountPrice` (lower than the regular price, or null), `costPrice`, `stock`\*, `lowStockThreshold`,
`availability`, `shortDescription`, `sku`, `subcategory`, `tags` (array or comma text),
`highlights` (array, repeats are left out), `isFeatured`, `isFlashSale`, `isBestSeller`, `isNewArrival`, `status`,
`visibility`, `imageLayout` (optional, see below). At least one photo is needed unless
`status` is `draft`.

`imageLayout` is the photos in display order, with the main one marked. For example, the second
file first and as the main photo:
`[{ "file": 1, "primary": true }, { "file": 0 }]`. Without it: file order, first photo main.

```json
201 Created
{
  "success": true,
  "message": "Product created successfully",
  "data": {
    "product": {
      "id": "665f…", "title": "Premium T-Shirt", "slug": "premium-t-shirt", "sku": "TEE-001",
      "price": 1200, "oldPrice": 1500, "regularPrice": 1500, "discountPrice": 1200, "discount": 20,
      "costPrice": 600, "stock": 40, "stockStatus": "in_stock", "status": "active",
      "image": "https://res.cloudinary.com/…/products/abc.webp",
      "images": [
        { "id": "…", "public_id": "products/abc", "secure_url": "https://res.cloudinary.com/…/products/abc.webp",
          "provider": "cloudinary", "width": 1200, "height": 1200, "format": "webp", "isPrimary": true, "order": 0 }
      ]
    }
  },
  "storage": { "fallback": 1, "warning": "Cloudinary was unavailable, so 1 photo was saved on the server instead." }
}
```

`storage` is present only when the fallback was used. `product` is also repeated at the top
level for the older Seller Center client.

### `GET /api/v1/products/:id`

Public. Returns only live products (not drafts / archived, not from unapproved sellers;
unlisted ones are included). The response never contains `costPrice`. `404` for anything else.

### `PUT /api/v1/products/:id`: edit

Same body as create; every field is optional (only the fields sent change).

- **Photos untouched:** send no `imageLayout` and no files.
- **Add photos:** send files without `imageLayout`. They are added after the existing photos.
- **Remove / replace / reorder / change the main photo:** send `imageLayout` with every photo
  to keep. `{ "id": "<existing photo id>" }` keeps a photo and `{ "file": n }` adds a new file.
  Photos left out are removed, and deleted from storage after the save. Example (replace the
  first photo, make it the main one, keep the second):
  `[{ "file": 0, "primary": true }, { "id": "6660…b2" }]`

Returns `200` with the same shape as create (`message: "Product updated successfully"`).
Sellers get `404` for products that aren't theirs. `PATCH /api/v1/products/:id` does the same.

### Listing moderation

A seller's new listing, and every edit that changes what shoppers read or see (title, brand,
category, SKU, descriptions, highlights, tags, prices, photos), is checked before it is saved. Stock
changes are not checked again. Create and edit responses then also carry
`moderation: { status, message, reasons, feedback, canResubmit, updatedAt }`, and the listing is
only shown in the shop, search and recommendations once its status is `approved`. Products from before
moderation have no status and stay on sale. Admin products and admin edits are not checked. The
status can never be set by the client. See [LISTING_MODERATION.md](LISTING_MODERATION.md).

Every saved photo is also fingerprinted (SHA-256, pHash, dHash) to find copied photos; uploaded files are
hashed from their original bytes, before resizing. Sellers can check a photo link first with
`POST /api/v1/products/images/check-duplicates`. See [COPIED_PHOTOS.md](COPIED_PHOTOS.md).

A seller's price is compared with similar products before the listing is saved (odd-price detection), and every
price change is kept in the product's price history (`GET /api/v1/products/:id/price-history`). Sellers may send
`priceExplanation` with an unusual price. See [PRICE_ANOMALY.md](PRICE_ANOMALY.md).

### `DELETE /api/v1/products/:id`

Deletes the product, then its photos from Cloudinary / the disk, except photos another
product or a past order still shows. Returns `{ "success": true, "message": "Product deleted" }`.

### Admin lists

| Endpoint | Notes |
| -------- | ----- |
| `GET /api/v1/admin/products` | Query: `search` (name, brand, SKU, tag), `status` (`all`/`active`/`draft`/`archived`), `stock` (`all`/`in_stock`/`low_stock`/`out_of_stock`), `category`, `sort` (`newest`, `oldest`, `name`, `price_asc`, `price_desc`, `stock_asc`, `stock_desc`), `page`, `limit` (≤ 50). Returns `products`, `total`, `page`, `pages`, `counts { all, active, draft, archived }`. |
| `GET /api/v1/admin/products/:id` | Any product, with `costPrice`: fills the edit form. |
| `GET /api/v1/admin/product-settings` | `images { maxImages, maxBytes, types, storage }`. No secrets. |

## Error codes

| Status | `code` | When |
| ------ | ------ | ---- |
| 400 | `VALIDATION_ERROR` | Field problems; `errors` maps field → message (e.g. `discountPrice`, `images`) |
| 400 | `INVALID_PRODUCT_ID` | Not a valid ObjectId |
| 400 | `TOO_MANY_IMAGES` | More than `MAX_PRODUCT_IMAGES` |
| 400 | `DUPLICATE_IMAGE` | The same photo twice in one request |
| 400 | `BROKEN_IMAGE` | A photo that can't be opened (damaged, cut off, or refused by Cloudinary as not an image) |
| 400 | `IMAGE_DIMENSIONS` | Wider / taller than 10000 px |
| 401 | `NO_TOKEN`, `TOKEN_EXPIRED`… | Not signed in (see AUTHENTICATION.md) |
| 403 | – / `FORBIDDEN` | Not an admin (or approved seller); sellers uploading files |
| 404 | `PRODUCT_NOT_FOUND` | No such product (or not yours, for a seller) |
| 409 | `DUPLICATE_SKU` | SKU used by another product |
| 409 | `EDIT_CONFLICT` | Someone else saved the product meanwhile |
| 413 | `IMAGE_TOO_LARGE` | A photo is over `MAX_IMAGE_SIZE_MB` |
| 415 | `UNSUPPORTED_IMAGE_TYPE` | Not a real JPG / PNG / WEBP |
| 429 | `RATE_LIMITED` | Too many product changes |
| 502 | `IMAGE_UPLOAD_FAILED` | Cloudinary failed and the fallback is off (or a partial upload failed; uploaded photos were removed) |
| 503 | `STORAGE_NOT_CONFIGURED` | No Cloudinary keys and the fallback is off |
| 503 | `STORAGE_UNAVAILABLE` | Cloudinary and the disk both failed |

## Production

- Set the Cloudinary variables on the host (on Render: Environment, see `render.yaml`).
- **Local photos need a persistent disk.** On Render's free plan the file system is wiped on
  every deploy, so `render.yaml` sets `ENABLE_LOCAL_FALLBACK=false`: uploads fail clearly when
  Cloudinary is down instead of saving photos that later vanish. With a paid plan, attach a
  **Render Disk** (e.g. mounted at `/var/data`), then set `ENABLE_LOCAL_FALLBACK=true` and
  `LOCAL_UPLOAD_DIR=/var/data/uploads/products`.
- `backend/uploads/` is git-ignored. Local photos are never part of a deploy and are never
  removed by one; keep the folder out of any clean-up scripts.
- Local photo URLs are stored as `/api/uploads/products/…`. The frontend puts `VITE_API_URL` in
  front, so they work when the API is on another domain.

## Tests

`cd backend && npm test` runs `test/products.test.ts`: 39 tests with an in-memory database, a
stand-in Cloudinary and a temporary upload folder. They cover create with and without photos,
wrong types, size and count limits, Cloudinary failure with fallback, both storages failing,
partial upload failure, edit details, add / remove / replace / reorder photos and change the
main one, delete with photo clean-up, customers and sellers refused, invalid ids, duplicate
SKUs, a database failure during an edit, concurrent edits, old single-photo products, and
path traversal on the photo URLs.
