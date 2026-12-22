# Low-stock and sold-out alerts

Sellers are told when a product reaches its low-stock threshold and when it sells out: a live notification, an email,
and the page **Seller Center → Inventory alerts** (`/seller/inventory-alerts`). They don't have to do anything for it.

## For the seller

- **Summary**: low-stock products, sold-out products, and both together.
- **Inventory Alerts**: the products that are low or sold out right now, with **Update stock**, **Threshold** and
  **View**. Filter, search (name, brand, SKU), sort, pages.
- **Alert history**: every alert so far, read or unread. They are the same notifications as in the bell.
- The threshold is per product: 5 unless changed, here or in the product form. 0 means: only when it is sold out.

Drafts and archived products are left out: nobody has to restock them.

## How a change is noticed

A product remembers what its seller was last told (`inventoryAlertStatus`): `normal`, `low_stock` or `sold_out`.

```
anything changes stock ──> checkStockAlerts([product])     in the background: nobody waits for it
                              │  one atomic update: only if the state is different from the remembered one
                              v
                    state, round + 1, due = true
                              │
              ┌───────────────┴──────────────┐
     notification (and live push)      email in the queue        both with the key stock:<product>:<round>, unique
              └───────────────┬──────────────┘
                              v
                          due = false
```

| Stock | State | Alert |
| --- | --- | --- |
| 15 → 4 (threshold 5) | normal → low_stock | Low stock |
| 4 → 3 | stays low_stock | none |
| 3 → 0 | low_stock → sold_out | Sold out |
| 0 → 20 | sold_out → normal | none; both are reset |
| 20 → 3 | normal → low_stock | Low stock, a new one |
| 0 → 2 (a cancelled order) | sold_out → low_stock | Low stock: it can be bought again, but is still low |
| 10 → 0 | normal → sold_out | Sold out only |

A changed threshold counts as well: raising it above the stock makes the product low.

| Stock changes in | How it is noticed |
| --- | --- |
| A new order | `controllers/orderController.ts`, after the order is saved |
| Product form, Update stock, an admin's edit (`PUT /api/v1/products/:id`) | `controllers/productController.ts` |
| A cancelled order or item (customer, seller, admin; that is also how refunds start) | `services/cancellations.ts`, after the transaction |
| A changed threshold | `services/inventoryAlerts.ts` |
| Anything else: the database, a script, a crash in between | `sweepStockAlerts()`, at start and every 5 minutes in the API server |

**Adding another place that changes stock?** Call `void productsChanged([productId])` after saving
(`services/productEvents.ts`; it also tells customers, [CUSTOMER_ALERTS.md](CUSTOMER_ALERTS.md)). If it is forgotten,
the sweep still finds it. A checkout that fails halfway puts the stock back and makes no alert.

### No alert twice, none lost

- The state is compared and changed in one database step. Of many orders at the same moment, one makes the alert.
- The notification's key is unique per account and the email's key is unique, so a second try can't repeat them.
- `due` stays set until both are saved. After a crash the sweep finishes the job.
- Right before an email is sent, the queue checks that the state is still the same. Restocked in the meantime: it is
  dropped (the notification stays in the history).

### Products from before this feature

When the server starts, products without a state get the one that fits their stock, **without** an alert: a seller with
forty low products would otherwise get forty at once. They are on the Inventory alerts page right away. The same goes for
a new product that is saved with little stock.

## Data

`products`:

| Field | |
| --- | --- |
| `lowStockThreshold` | Default 5 (existed already) |
| `inventoryAlertStatus` | `normal`, `low_stock`, `sold_out`. Never sent to the shop |
| `inventoryAlert` | `round`, `due`, `stock` and `at` of the last change |

Indexes: `{ seller, stock }`, and `{ inventoryAlert.due }` (partial: only those that still have to be sent).

`notifications` (the existing collection; types `low_stock` and `out_of_stock`, the latter is `sold_out` in this API):
new fields `productTitle` (so the history keeps the name of a deleted product), `stockQuantity` and `updatedAt`; index
`{ user, deletedAt, type, createdAt }`. `user` is the seller.

Nothing has to be migrated by hand.

## API

All under `/api/v1/seller`, for signed-in sellers. Somebody else's alert or product answers 404, like one that doesn't exist.

| Endpoint | |
| --- | --- |
| `GET /inventory-alerts` | History, newest first. `type` (`all`, `low_stock`, `sold_out`), `status` (`all`, `unread`, `read`), `search`, `page`, `limit` (max 50) |
| `GET /inventory-alerts/summary` | `lowStock`, `soldOut`, `needRestocking`, `products`, `unread` |
| `GET /inventory-alerts/products` | What is low or sold out now. `type`, `search`, `sort` (`stock`, `recent`, `name`), `page`, `limit` |
| `GET /inventory-alerts/:id` | One alert |
| `PATCH /inventory-alerts/:id/read` | |
| `PATCH /inventory-alerts/read-all` | Only these alerts; other notifications stay unread |
| `PATCH /products/:id/low-stock-threshold` | `{ "lowStockThreshold": 10 }`, 0 to 10000. Approved shops only; 100 per 15 minutes |

The stock itself is changed with the existing `PUT /api/v1/products/:id` (`{ "stock": 20 }`).

## Emails

**Low Stock Alert: Your Product Needs Restocking** and **Sold Out Alert: Your Product Is Now Out of Stock**, through the
[email queue](EMAIL.md) (retries, log at `/admin/emails`), after orders and security emails. `STOCK_ALERT_EMAILS=off`
turns them off; the notifications stay.

## Where it is

| | |
| --- | --- |
| Detection, sweep, start | `backend/src/services/stockAlerts.ts` |
| What the seller reads | `backend/src/services/inventoryAlerts.ts`, `controllers/inventoryAlertController.ts`, `validators/inventoryAlertValidator.ts`, `routes/sellerRoutes.ts` |
| Texts | `stockNotice` in `views/notifications/index.ts`, `views/emails/stockAlertEmails.ts` |
| Page | `frontend/src/pages/seller/SellerInventoryAlerts.tsx`, `components/seller/inventory/` |
| Types | `shared/src/inventoryAlert.ts` |
| Tests | `backend/test/inventoryAlerts.test.ts` |
