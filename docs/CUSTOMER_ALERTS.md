# Price-drop and low-stock alerts for customers

Customers are told when something in their **cart or wishlist** gets cheaper or is almost sold out: a live notification,
an email, and a tag on the product in the cart, at checkout and in the wishlist. They don't have to do anything for it.

Sellers have their own stock alerts ([INVENTORY_ALERTS.md](INVENTORY_ALERTS.md)).

## When

| Change | Alert |
| --- | --- |
| Price 85,000 → 75,000 | Price drop, 11.76% |
| Then 75,000 → 70,000 | Price drop, a new one |
| A higher price, the same price, only the crossed-out price | none |
| A flash sale or campaign starts ([CAMPAIGNS.md](CAMPAIGNS.md)) | Price drop, within half a minute. Each sale price once, also when the sale is paused and resumed |
| Stock 20 → 3 (limit 5) | Low stock |
| 3 → 2, or 2 → 4 | none: still low |
| 4 → 20 → 5 | Low stock, a new one |
| 20 → 0, then 0 → 3 | none. Sold out: the wishlist offers "Notify me" ([STOCK_NOTIFICATIONS.md](STOCK_NOTIFICATIONS.md)) |

- The low-stock limit is the product's own `lowStockThreshold`: 5 unless the seller changes it. Raising it above the
  stock also counts as running low; 0 means no low-stock alerts.
- Only products that can be bought now: no drafts, archived, coming soon, discontinued or sold-out ones. A price that
  dropped meanwhile is told once the product can be bought again.
- In the cart **and** the wishlist: one alert.
- Who bought it isn't told about the stock of their cart: the order takes it out of the cart first.
- Customers and sellers (who shop with the same account) get them; sellers not about their own products. Admins and
  blocked or closing accounts don't.

## How a change is noticed

```
order, cancellation, edit by a seller or admin ──> productsChanged([product])          services/productEvents.ts
                                                     ├─ checkStockAlerts()      the seller
                                                     └─ checkCustomerAlerts()   the customers   services/customerAlerts.ts
  1. look        compare price and stock with `customerAlert` on the product (what was seen last)
  2. remember    replace it, only if nobody changed the product or it meanwhile; priceDue / lowDue = true
  3. who         everyone with the product in their wishlist or cart, each once, 300 at a time
  4. preferences of each account
  5. tell        notification (and live push), email in the queue
  6. done        priceDue / lowDue = false
```

Nobody waits for it: the request that changed the product has been answered already.

**Adding another place that changes a price or stock?** Call `void productsChanged([productId])` after saving. If it is
forgotten, `sweepCustomerAlerts()` finds it: flash sales and unfinished alerts every 30 seconds, all products every
5 minutes.

### No alert twice, none lost

- Of many changes at the same moment, one makes the alert (`customerAlert.v` goes up with each).
- The notification's key is unique per account, the email's key is unique:
  `price-drop:<product>:<round>`, `saved-low-stock:<product>:<round>`.
- After a crash halfway the sweep tells the rest; those who know already aren't told again.
- An email can wait in the queue. Right before sending it is checked once more (`services/emailHooks.ts`): still saved,
  still wanted, still that price, still low. Otherwise it is dropped. Failed emails are retried ([EMAIL.md](EMAIL.md)).

At the first start after this feature, every product's price and stock of that moment become the starting point
(`baselineCustomerAlerts()`): no alerts for what was cheap or low already.

## The cart in the account

The cart lives in the browser. To know whose cart a product is in, a signed-in account's cart is saved on the server as
well (`models/Cart.ts`): products and quantities, never prices. That also makes it follow the customer to other devices.
`hooks/useCartSync.ts` decides which one counts:

| On sign-in or a reload | Result |
| --- | --- |
| The browser's cart is as it was last saved | the account's cart (it may have changed elsewhere) |
| Changed since then, same account | the browser's cart |
| Put together as a guest | both together |
| Saved for another account before | this account's own cart |

Guests see the tags, but get no alerts: there is nobody to tell.

A line never goes over the stock, or over 10, the most of one product in an order (`utils/cart.ts`). That holds for every
"Add to cart" as well as for the cart's own − and +. While the cart is open it asks for the stock again every minute and on
coming back to the tab. When the stock fell below what is in the cart, the line says so with a button that lowers it, and
checkout waits until no line has a problem. The server checks the stock again when the order is placed.

What customers pay never comes from a cart. The cart and checkout ask for the prices (`POST /api/v1/cart/prices`), and
placing the order reads the products again ([CAMPAIGNS.md](CAMPAIGNS.md)).

## Preferences

**Account → Notification settings** (`/settings/notifications`): *Price-drop alerts* and *Wishlist updates* (low stock),
each in the app and by email by itself. Low-stock emails are off until somebody switches them on. Everything about these
settings: [NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md).

## API

| | |
| --- | --- |
| `GET /api/v1/cart` | The signed-in account's cart, with the products as they are now |
| `PUT /api/v1/cart` | `{ items: [{ productId, quantity }] }`: the whole cart. Up to 100 products |
| `POST /api/v1/cart/prices` | Each line now also has `stock`, `lowStock`, `status` and `priceDrop` |
| `GET /api/v1/wishlist` | Each item now also has `priceDrop` (since it was saved) and `lowStock` |

Reading the notifications, the unread count and marking them read: [NOTIFICATIONS.md](NOTIFICATIONS.md). Their types are
`price_drop` and `saved_low_stock` (`low_stock` is the seller's).

"Price Dropped!" is shown for 30 days, while the product still costs less than before the drop.

## Settings

| `backend/.env` | |
| --- | --- |
| `CUSTOMER_ALERT_EMAILS=off` | No emails, only the notifications on the site |
| `CART_WRITE_RATE_LIMIT` | `PUT /api/v1/cart` per account per 15 minutes (600) |

Tests: `backend/test/customerAlerts.test.ts`.
