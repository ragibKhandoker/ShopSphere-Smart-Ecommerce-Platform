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
```

- The server decides what is allowed (`SELLER_NEXT`, `SELLER_CAN_CANCEL` and `ADMIN_NEXT` in `models/Order.ts`).
  A step can't be skipped or taken back, except that "out for delivery" may be left out.
- Admins can still move a whole order, or one part of it, straight to shipped, delivered or cancelled.
- A seller can cancel until the parcel is shipped, and must give a reason, which the customer sees. The items go back in
  stock. If the order isn't paid yet, its total goes down by that part.
- `returned` exists for a future return flow. Nothing leads to it yet, and nothing is refunded automatically.
- `Order.status` (placed, shipped, delivered, cancelled) follows from the parts: the slowest one that isn't cancelled.
- Each change is one write that only succeeds if the parts still have the status that was checked. Two changes at the
  same moment can't both happen.

## Payment

Payment belongs to the whole order and is separate from delivery. A seller can't change it. When sellers deliver an order
themselves it stays unpaid until an admin presses **Confirm payment** at `/admin/orders`. Only then does it count as
revenue, and only then can its products be reviewed. When an admin marks a whole order as delivered, it is paid at once.

## What a seller sees

- Only their own lines, at the price they were sold for, and their own part's status. Never the order's total, other
  sellers' products or the customer's email address.
- The street, postal code and phone number only on the details page, and only until the part is delivered or cancelled.
- An order without their products answers `404`, like one that doesn't exist.

## Statistics

Counted from the seller's lines in all orders.

| Number | How |
| --- | --- |
| Total, and each status | The seller's parts |
| Items sold | Units, without cancelled and returned parts |
| Order value | Subtotals, without cancelled and returned parts, paid or not |
| Paid by customers | The part of the order value in paid orders |
| Not paid yet | Order value minus the paid part |
| Average order | Order value divided by the orders it counts |

They are before coupons and are sales figures, not payouts. The app has no payouts or fees.

## API

All need a seller's access token (`401` without one, `403` for customers and admins).

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/seller/orders` | Query below. `orders`, page details, and `counts` per status |
| GET | `/api/seller/orders/stats` | The numbers above |
| GET | `/api/seller/orders/:id` | One order with address, tracking and history |
| GET | `/api/seller/orders/:id/history` | Every change: from, to, when, by whom, note |
| PATCH | `/api/seller/orders/:id/status` | `{ status, note?, shipment? }`; `shipment` as in [EMAIL.md](EMAIL.md) |
| POST | `/api/seller/orders/:id/cancel` | `{ reason }`, 5 to 300 characters |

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
| PATCH | `/api/orders/:id/status` | Optional `fulfillmentId`: only that part |
| PATCH | `/api/orders/:id/payment` | `{ "status": "paid" }`, for a delivered order |

## Emails

Each change of a part emails the customer (`packageUpdate`) with the order number, the shop, the previous and the new
status, the time, and the tracking details or the reason. See [EMAIL.md](EMAIL.md).

## Older orders

Orders from before this feature get their parts when the server starts (`addMissingFulfillments`). It only adds the
missing field, and does nothing the next time. No command is needed. `SELLER_ORDER_RATE_LIMIT` (300 changes per account
per 15 minutes) is optional.
