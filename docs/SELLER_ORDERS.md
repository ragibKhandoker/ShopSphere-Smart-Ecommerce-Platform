# Seller orders

Sellers manage the orders of their own products at `/seller/orders`. Each seller has their own **part** of an order
(`Order.fulfillments`), with its own status, history, subtotal and tracking details. ShopSphere's own products in an
order are a part too, without a seller.

Code: `services/fulfillments.ts` (parts and every status change), `services/sellerOrders.ts` (what a seller sees),
`controllers/sellerOrderController.ts`, and `pages/seller/SellerOrders.tsx` in the frontend.

## Statuses

```
pending → confirmed → processing → packed → shipped → (out for delivery) → delivered
   └──────────┴────────────┴──────────┴→ cancelled

shipped or out for delivery → delivery failed → out for delivery again
```

- The server decides what is allowed (`SELLER_NEXT` and `ADMIN_NEXT` in `models/Order.ts`).
  A step can't be skipped or taken back, except that "out for delivery" may be left out.
- **Delivery failed** needs a note that says why; the customer doesn't see it. The seller sends the parcel again, or an
  admin cancels it. Moving the rest of an order along leaves such a part as it is.
- Admins can still move a whole order, or one part of it, straight to shipped or delivered.
- A seller can cancel their part, or some of its items, until the parcel is shipped. Reasons, stock, refunds and requests
  from customers: [CANCELLATIONS.md](CANCELLATIONS.md).
- `returned` exists for a future return flow. Nothing leads to it yet, and nothing is refunded automatically.
- Each seller's part records the platform commission rate that applied when the order was placed (`commissionRate`).
  Customers don't see it. Sellers see the fee in their store analytics: [SELLER_ANALYTICS.md](SELLER_ANALYTICS.md).
- `Order.status` (placed, shipped, delivered, cancelled) follows from the parts: the slowest one that isn't cancelled.
- Each change is one write that only succeeds if the parts still have the status that was checked. Two changes at the
  same moment can't both happen.

## Payment

Payment belongs to the whole order and is separate from delivery. A seller can't change it. When sellers deliver an order
themselves it stays unpaid until an admin presses **Confirm payment** at `/admin/orders`. Only then does it count as
revenue, and only then can its products be reviewed. When an admin marks a whole order as delivered, it is paid at once.

## What a seller sees

- Only their own lines, at the price they were sold for, and their own part's status. Never the order's total or
  other sellers' products.
- The customer's name and email address in the list and on the details page. The email address only until the part is
  delivered or cancelled.
- The street, postal code and phone number only on the details page, and only until the part is delivered or cancelled.
- An order without their products answers `404`, like one that doesn't exist.

## Note to the seller

At checkout the customer can leave a note of up to 500 characters (`sellerNote` in `POST /api/v1/orders`, kept in
`Order.sellerNote`; `null` when there is none). Every seller with a product in the order can read it under "Customer
Note"; the list of orders only says that there is one (`hasNote`), and admins and the customer see it with the order. Nobody can
change it later: the field is immutable. It is plain text: HTML in it is shown as typed, never run.

**Customer notes** (`/seller/notes`) lists all notes in full, newest first, with the order, the customer, the date and
the seller's own products. It can be searched, and limited to orders that still have to be delivered. Notes on orders
without a product of this seller never appear there.

## Statistics

Counted from the seller's lines in all orders.

| Number | How |
| --- | --- |
| Total, and each status | The seller's parts |
| Items sold | Units, without what was cancelled or returned |
| Order value | Subtotals, without what was cancelled or returned, paid or not |
| Paid by customers | The part of the order value in paid orders |
| Not paid yet | Order value minus the paid part |
| Average order | Order value divided by the orders it counts |

They are before coupons and are sales figures, not payouts. The app has no payouts or fees.

## API

All need a seller's access token (`401` without one, `403` for customers and admins).

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/v1/seller/orders` | Query below. `orders`, page details, and `counts` per status |
| GET | `/api/v1/seller/orders/stats` | The numbers above |
| GET | `/api/v1/seller/order-notes` | The customers' notes. Query: `status` (`all`, `open`), `search` (also in the note), `page`, `limit` |
| GET | `/api/v1/seller/orders/:id` | One order with address, tracking and history |
| GET | `/api/v1/seller/orders/:id/history` | Every change: from, to, when, by whom, note |
| PATCH | `/api/v1/seller/orders/:id/status` | `{ status, note?, shipment? }`; `shipment` as in [EMAIL.md](EMAIL.md) |
| POST | `/api/v1/seller/orders/:id/cancel` | `{ reason, description?, items? }`, see [CANCELLATIONS.md](CANCELLATIONS.md) |

| Query | Values |
| --- | --- |
| `search` | Order number, customer name or product name |
| `status` | `all` or any status |
| `payment` | `all`, `paid`, `unpaid` (also cancelled), `pending` (still expected), `failed`, `refunded` |
| `range` | `all`, `today`, `7d`, `30d`, or `custom` with `from` and/or `to` (`YYYY-MM-DD`, days in Bangladesh) |
| `sort` | `newest`, `oldest`, `value_high`, `value_low` |
| `page`, `limit` | |

A change that isn't possible (any more) answers `409`. For admins:

| Method | Endpoint | |
| --- | --- | --- |
| PATCH | `/api/v1/orders/:id/status` | Optional `fulfillmentId`: only that part. `delivery_failed` needs it, and a `note` |
| PATCH | `/api/v1/orders/:id/payment` | `{ "status": "paid" }`, for a delivered order |

## What the customer sees

My orders and the order page show the seller's own step (Confirmed, Processing, Packed, ...). When several shops are in
one order, each shop is listed with its own status. The steps and their history come with `GET /api/v1/orders/:id`.

## Emails

A new order emails each seller in it once (`newOrder`), with their own items and the order number. The customer's
address, phone number and email address are not in it: the seller opens the order for those.

Each change of a part emails the customer (`packageUpdate`) with the order number, the shop, the previous and the new
status, the time, and the tracking details or the reason. See [EMAIL.md](EMAIL.md).

## Older orders

Orders from before this feature get their parts when the server starts (`addMissingFulfillments`). It only adds the
missing field, and does nothing the next time. No command is needed. `SELLER_ORDER_RATE_LIMIT` (300 changes per account
per 15 minutes) is optional.

## Failed deliveries and COD checks

- Marking a parcel as **Delivery failed** asks for a **reason** (customer unavailable, refused, wrong address, courier issue, weather or outside cause, other) next to the note. Only customer-caused reasons count towards the COD risk score. Courier and outside causes never do. See [COD_RISK.md](COD_RISK.md).
- An order still waiting for a cash on delivery check shows **Awaiting COD check** (`codHold: true`, no `nextStatuses`). It can't be moved on until it is approved. Cancelling still works.
