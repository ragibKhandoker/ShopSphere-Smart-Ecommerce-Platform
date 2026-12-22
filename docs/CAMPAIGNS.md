# Flash Sales & Campaigns

Admins plan sales ahead: a campaign has a name, a type, a start and end time, and a list of products, each with
its own discount, sale stock, and limit per customer. A campaign starts and ends by itself. Customers see an
upcoming campaign with a "starts in" countdown. While it runs, they see an "ends in" countdown and the sale prices
on the homepage, the campaign pages, product pages, product cards, the cart, and checkout.

The product's own `price` is **never changed**. The sale price is worked out on the server whenever a product is
shown, and again when an order is placed. When a campaign ends, is paused, or is cancelled, the regular price
is back right away.

## Who can do what

| Action | Who |
| --- | --- |
| See running and upcoming campaigns, their products and countdowns | Everyone, including guests |
| Buy at the sale price | Signed-in customers, within the campaign's stock and limit per customer |
| Create, edit, pause, resume, cancel and delete campaigns; see sales figures | Admins |

Sellers don't manage campaigns. An admin can put any listed product in a campaign, from ShopSphere or from a seller.

## Statuses

| Status | Meaning |
| --- | --- |
| `draft` | Being prepared. Customers don't see it, and it reserves nothing. |
| `scheduled` | Published, waiting for its start. Customers see it as upcoming. |
| `active` | Running: the sale prices apply. |
| `paused` | Stopped by an admin. Regular prices apply until it is resumed. |
| `completed` | Its end time has passed. It is locked. |
| `cancelled` | Stopped for good by an admin. It is locked. |

**The server's clock decides.** `statusAt()` (models/Campaign.ts) works out the status from the stored status,
`startAt`, `endAt` and the server's time. A scheduled campaign whose start has passed counts as `active`, even if
the scheduler hasn't run yet. Prices, lists and checkout all use this, so a sale starts and ends at the exact
second. The browser's clock is never trusted.

### The scheduler

`services/campaignScheduler.ts` runs every `CAMPAIGN_SCHEDULER_INTERVAL_SECONDS` (default 30) and records the
changes: `scheduled → active` once the start has passed, and `scheduled / active / paused → completed` once the
end has passed. It adds a history entry ("Started on schedule" or "Ended on schedule"), updates the product
lines, and clears the caches.

- **Safe with many servers:** each change is a conditional update (`updateOne({ _id, status: <old> }, …)`), so
  when two servers run it at once, only one of them changes a campaign. No lock is needed.
- **Safe after a restart:** it runs right away when it starts and catches up on everything that is due. Prices
  were already right in the meantime, because they don't depend on it.
- **External cron (optional):** set `CAMPAIGN_CRON_SECRET` (24+ characters) and call
  `POST /api/v1/campaigns/schedule/run` with `Authorization: Bearer <secret>`. Set `CAMPAIGN_SCHEDULER=off` to turn
  off the built-in timer, for example on serverless hosting.

## Pricing

Each product line has a `discountType` and a `discountValue`:

| Type | Sale price |
| --- | --- |
| `percentage` | price − price × value / 100 (1–99%) |
| `fixed_amount` | price − value |
| `fixed_price` | value |

- The sale price is worked out from the product's **current** price, rounded to whole taka. If the seller
  later changes the price, the sale follows it.
- It applies only if it is **lower** than the regular selling price. Otherwise the regular price stays, and the
  admin page flags the line.
- When it applies, product JSON gets `price` = sale price, `oldPrice` = the regular selling price, `discount`,
  and a `campaign` object (`id, slug, name, type, price, regularPrice, discount, endsAt, allocated, remaining,
  soldOut, maxPerCustomer`).
- A product can be in only one non-draft campaign at a time (scheduled, active or paused) with overlapping
  times. Otherwise the save is refused with `CAMPAIGN_OVERLAP`.
- **Coupons stack:** a coupon is worked out on the sale price (subtotal after campaign prices). The coupon's own
  rules (minimum order, maximum discount) apply to that subtotal.

## Campaign stock and limits

- `allocatedStock`: how many units can be sold at the sale price (empty = no separate limit, only the product's
  stock). `soldQuantity` counts them.
- `maxPerCustomer`: units one customer can buy at the sale price, over all their orders (empty = no limit).
  `CampaignPurchase` keeps the count per customer.
- **No overselling:** when an order is placed, the units are taken with one conditional update:
  `soldQuantity + qty ≤ allocatedStock`, the line is still live, and the time is inside the window. The
  customer's count is taken with a conditional upsert. If either fails, everything taken for the order is
  given back. The test with 8 buyers at the same time and 3 units always sells exactly 3.
- If an order asks for more than is left, it is refused with `CAMPAIGN_STOCK` (409) or `CAMPAIGN_LIMIT` (409)
  and a message that says how many are left. When nothing is left, the line is sold at the regular price, and
  the price check in checkout (`expectedTotal` → `PRICE_CHANGED`) tells the customer first.
- **Cancellation gives the units back:** cancelling an order (by the customer, seller or admin) lowers
  `soldQuantity` and the customer's count, once only (inside the same `restock` that returns product stock).

## Orders

Each order item bought at a sale price stores `campaign: { id, name, regularPrice }`, which is shown in the order
details. The stored `price` is the price paid. Campaign figures use these items: orders, units, and revenue,
not counting cancelled orders, failed payments, or cancelled or returned items.

## Editing rules

- Completed and cancelled campaigns can't be edited (`CAMPAIGN_LOCKED`).
- Once a campaign has started: its start can't change, it can't go back to draft, products that already sold
  can't be removed, and `allocatedStock` can't go below `soldQuantity`.
- Edits send the `updatedAt` they started from. If another admin saved in between, the save is refused with
  `EDIT_CONFLICT`.
- Delete: only drafts, or cancelled campaigns that have no orders. Deleting hides it (`isDeleted`) and removes
  its product lines. Otherwise you get `CAMPAIGN_HAS_ORDERS`.
- Pause, resume, cancel and delete ask for confirmation in the admin pages and take an optional note, which is
  saved in the history and the audit log.

## API

All responses use the standard envelope. Dates are ISO strings. Campaign replies also carry `serverTime`, which
the pages use to keep their countdowns on the server's clock.

### Customer

| Request | Returns |
| --- | --- |
| `GET /api/v1/campaigns` | `{ active: PublicCampaign[], upcoming: PublicCampaign[], serverTime }` |
| `GET /api/v1/campaigns/active`, `/upcoming` | One of the two lists |
| `GET /api/v1/campaigns/:slug` | `{ campaign }` (404 `CAMPAIGN_NOT_FOUND` for drafts, ended or cancelled ones) |
| `GET /api/v1/campaigns/:slug/products?category=&search=&sort=discount\|price_asc\|price_desc\|ending_stock\|newest&page=&limit=` | `{ products: [{ product, campaignPrice, regularPrice, discount, allocated, remaining, soldOut, maxPerCustomer }], total, pages, categories }` |
| `POST /api/v1/cart/prices` `{ items: [{ productId, quantity }] }` | `{ prices: [{ productId, price, regularPrice, campaign, campaignAllowance, stock, lowStock, status, priceDrop }] }`. With a token, `campaignAllowance` takes the customer's earlier purchases into account |

```json
{
  "success": true,
  "active": [{
    "id": "6b22…", "slug": "lightning-deal", "name": "Lightning Deal", "type": "flash_sale", "status": "active",
    "startAt": "2026-12-16T17:50:00.000Z", "endAt": "2026-12-16T17:52:15.000Z",
    "productCount": 2, "maxDiscount": 20, "bannerImage": "", "description": "Two hot deals for a short time."
  }],
  "upcoming": [],
  "serverTime": "2026-12-16T17:50:41.120Z"
}
```

### Admin (`authorize('admin')`)

| Request | Notes |
| --- | --- |
| `GET /api/v1/admin/campaigns?status=&type=&search=&page=&limit=` | `{ campaigns, summary, total, pages }`. `summary` has the six figures for the cards |
| `POST /api/v1/admin/campaigns` | Create (201) |
| `GET /api/v1/admin/campaigns/:id` | Details with products, sales figures and history |
| `PUT /api/v1/admin/campaigns/:id` | Edit (send `updatedAt`) |
| `PATCH /api/v1/admin/campaigns/:id/pause` / `resume` / `cancel` | Optional `{ note }` |
| `DELETE /api/v1/admin/campaigns/:id` | Drafts, or cancelled with no orders |
| `PUT /api/v1/admin/campaigns/:id/banner` | multipart `image` (JPG/PNG/WEBP, 5 MB) |
| `GET /api/v1/admin/campaigns/product-options?search=&category=&startAt=&endAt=&exclude=&page=` | Product picker. `busyIn` names an overlapping campaign |

Create / edit body:

```json
{
  "name": "Winter Mega Flash Sale",
  "description": "Big savings on phones.",
  "type": "flash_sale",
  "startAt": "2026-12-20T04:00:00.000Z",
  "endAt": "2026-12-20T16:00:00.000Z",
  "status": "scheduled",
  "bannerImage": "",
  "products": [
    { "productId": "6b22…", "discountType": "percentage", "discountValue": 30, "allocatedStock": 50, "maxPerCustomer": 2 },
    { "productId": "6b23…", "discountType": "fixed_price", "discountValue": 45000, "allocatedStock": null, "maxPerCustomer": null }
  ]
}
```

`type` is one of `flash_sale, seasonal, festival, special, clearance, custom`. A campaign can run for at most
90 days and hold at most 200 products. A scheduled campaign needs at least one product. Error codes:
`VALIDATION_ERROR`, `CAMPAIGN_NOT_FOUND`, `CAMPAIGN_LOCKED`, `CAMPAIGN_OVERLAP`, `CAMPAIGN_HAS_ORDERS`,
`INVALID_TRANSITION`, `EDIT_CONFLICT`. In checkout: `CAMPAIGN_STOCK`, `CAMPAIGN_LIMIT`, `PRICE_CHANGED`.

Every admin change is written to the audit log (`campaign.created / updated / paused / resumed / cancelled /
deleted`).

## Data

- **Campaign:** name, slug (unique), description, bannerImage, campaignType, startAt, endAt, status,
  productCount, createdBy, updatedBy, history (the last 50 status changes), isDeleted. Indexes:
  `{status, startAt}`, `{status, endAt}`, `{isDeleted, createdAt}`.
- **CampaignProduct:** campaign, product, discountType, discountValue, campaignPrice and regularPrice (saved
  values for the admin), allocatedStock, soldQuantity, maxPerCustomer, plus copies of startAt, endAt and `live`
  for a fast lookup. Unique `{campaign, product}`; indexes `{product, live, endAt}` and `{live, endAt}`.
- **CampaignPurchase:** campaignProduct, user, quantity. Unique `{campaignProduct, user}`.
- **Order item:** an optional `campaign { campaignId, campaignProduct, name, regularPrice }`, indexed on
  `items.campaign.campaignId`.

## Caching

- A list of the running sale prices is kept in each server's memory for `CAMPAIGN_CACHE_SECONDS` (default 15)
  and loaded at most once per period, by the product, search, homepage, wishlist and campaign routes. The time
  window is still checked on every read, so a sale never shows after its end. Every admin change and every
  scheduler change clears it at once on that server.
- The public campaign list is kept for the same time. Customer campaign replies are sent with
  `Cache-Control: public, max-age=0, s-maxage=10`: a CDN may keep them 10 seconds, browsers always ask again.
- **Checkout never uses a cache:** it reads the campaign lines from the database.

## Frontend

- **Countdown:** `components/campaigns/CampaignCountdown.tsx` (Days / Hours / Minutes / Seconds tiles, or one
  short line). All countdowns on a page share one timer (`hooks/useSecondTick.ts`). The time is the server's:
  `utils/serverClock.ts` keeps the difference between the device clock and `serverTime`. At zero, the page
  reloads its data once (and tries again a few times if the reply still shows the old state), so "starts in"
  becomes "ends in" and a sale ends without a page reload.
- **Homepage:** a Flash Deals section (`HomeCampaignSection`) above the other shelves: the running campaign that
  ends soonest, or else the next one to start.
- **Pages:** `/campaigns` (all running and upcoming sales), `/campaigns/:slug` (products with search, category
  filter and sort, stock bars, add to cart).
- **Product page:** a sale box with the countdown, the stock left and the limit per customer. Product cards
  show a "Flash Sale" label and "N left at this price".
- **Checkout:** asks `POST /api/v1/cart/prices` whenever the cart changes. It updates the prices, says what changed
  and why ("the sale price no longer applies"), shows the regular price struck through, and warns when the
  quantity is more than is left or allowed.
- **Admin:** Store admin → Flash sales (`/admin/campaigns`): six summary cards, status tabs, a type filter,
  search, and a table with view, edit, pause, resume, cancel and delete. `/admin/campaigns/new` and `/:id/edit`
  hold the form with a product picker (search and category) and a live price preview for each product.
  `/admin/campaigns/:id` shows details: countdown, sales figures (orders, units, revenue, sell-through,
  conversion), products and history.

## Settings (backend `.env`, all optional)

| Name | Default | Meaning |
| --- | --- | --- |
| `CAMPAIGN_SCHEDULER_INTERVAL_SECONDS` | 30 | How often the scheduler runs |
| `CAMPAIGN_SCHEDULER` | on | `off` turns off this server's timer |
| `CAMPAIGN_CRON_SECRET` | unset | Turns on `POST /api/v1/campaigns/schedule/run` |
| `CAMPAIGN_CACHE_SECONDS` | 15 | Memory cache for sale prices and the public list |
| `CAMPAIGN_WRITE_RATE_LIMIT` | 120 | Admin campaign changes per account per 15 minutes |
| `CART_PRICES_RATE_LIMIT` | 240 | Cart price checks per IP per 15 minutes |

## Known limitations

- The memory caches are per server. With several servers, another server may show a change up to
  `CAMPAIGN_CACHE_SECONDS` late; checkout is always right.
- The older `isFlashSale` / `flashSaleEndsAt` fields on products still work as before. Campaigns don't use
  them, and the homepage "Flash deals" shelf still lists those products.
- Customers aren't notified by email when a campaign starts. The countdown and homepage section serve that
  purpose.
- Views and conversion in the sales figures come from product page views during the campaign, so they are
  estimates.
