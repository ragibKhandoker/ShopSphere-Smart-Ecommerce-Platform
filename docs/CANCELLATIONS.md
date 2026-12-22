# Cancelling orders

Customers, sellers and admins can cancel an order, some of its items, or some pieces of one item. What is cancelled goes
back in stock by itself, exactly once.

Code: `services/cancellations.ts` (the rules, and the one way to cancel), `services/inventory.ts` (stock and its history),
`services/cancellationLists.ts` (admin lists), `controllers/cancellationController.ts`, `models/InventoryTransaction.ts`.
Types: `shared/src/cancellation.ts`.

## Who can cancel what

Every seller has their own part of an order ([SELLER_ORDERS.md](SELLER_ORDERS.md)), and the rules apply to each part.

| Status of the part | Customer (own orders) | Seller (own items) | Admin |
| --- | --- | --- | --- |
| Pending, confirmed | Cancels directly | Cancels | Cancels |
| Processing, packed | Asks the seller, once per part | Cancels, or answers the request | Cancels, or answers the request |
| Delivery failed | No | No, only sends it again | Cancels |
| Shipped, out for delivery, delivered | No | No | Only with `override: true` and an explanation |
| Cancelled, returned | No | No | No |

- The rules are at the top of `models/Order.ts` (`CUSTOMER_CAN_CANCEL`, `CUSTOMER_CAN_ASK`, `SELLER_CAN_CANCEL`,
  `ADMIN_CAN_OVERRIDE`). The server checks them every time; the website only hides buttons.
- Someone else's order answers `404`, like one that doesn't exist.
- There is no account type for couriers. Whoever sends the parcel (the seller, or an admin) records **Delivery failed**
  and says why. That changes no stock: the parcel is sent again, or an admin cancels it and the items go back in stock.
- While a request waits for an answer, the part can't be moved to the next status.
- A reason from the role's own list is required. "Other" also needs a description (500 characters at most).
- An override puts the items back in stock right away, so only use it for goods that really come back.

## What happens

1. The order is changed in one write, which only succeeds if it is still as it was when the rules were checked. A second
   click, another tab or another role at the same moment gets `409`, or the answer of the first one.
2. The stock of each product goes up by what was cancelled, and the change is written to the stock history.
3. A part without any items left becomes `cancelled`. An order with some items left is marked as partially cancelled. When
   nothing is left, the order is cancelled and its coupon is given back.
4. The customer and the sellers concerned get an email.

`Order.cancellations` keeps who, which role, why, when, which items, their previous status, the status of
the whole order before and after, when the stock was put back, and the refund. No endpoint changes or deletes an entry,
except for the progress of its refund.

### Stock is never put back twice

- MongoDB with transactions (Atlas, replica set): steps 1 to 3 happen together or not at all.
- MongoDB without transactions (a single local server): the same steps, one after the other. Those still to do are kept in
  `Order.pendingRestocks`, and the server finishes them at startup and every 30 seconds.
- In both cases each movement has its own reference. The product remembers it (`restockRefs`) in the same write that
  raises the stock, and `InventoryTransaction.referenceId` is unique. A repeated step changes nothing.
- The website sends a `requestId` with each cancellation, so a repeated request gets the same answer.

## Money

- **Not paid yet:** the total goes down, no refund is needed.
- **Paid:** the cancellation gets a refund with status `pending`. The order keeps its total and shows the refund next to it.
  The amount takes the coupon into account, and includes delivery when the whole order is cancelled.
- The app has no online payment, so it can't send money back itself. An admin transfers it and then records it under
  **Cancellations > Refunds**: `processing`, `refunded` (final) or `failed`. Nothing is marked as refunded automatically.
- The order's payment status becomes `refunded` only when the whole order is cancelled and all its refunds were sent.
- The dashboard's revenue, the store's units sold and the seller's numbers leave out what was cancelled.

## Pages

| Page | |
| --- | --- |
| `/my-orders/:id` | Cancel, ask to cancel, cancellation history; for a cancelled order the reason, stock and refund |
| `/my-cancellations` | Everything that was cancelled in the customer's own orders |
| `/seller/orders/:id` | Cancel items, answer a request, history |
| `/seller/inventory` | Stock history of the seller's products |
| `/admin/orders` | Cancel an order, a part or items, also as an exception |
| `/admin/cancellations` | Tabs: cancellations, requests, refunds, stock history |

## API

`items` is `[{ productId, quantity }]`. Leave it out to cancel everything that can be cancelled.

| Method | Endpoint | Who | Body or query |
| --- | --- | --- | --- |
| POST | `/api/v1/orders/:id/cancel` | Customer | `reason`, `description?`, `items?`, `requestId?` |
| POST | `/api/v1/orders/:id/cancellation-requests` | Customer | `fulfillmentId`, `reason`, `description?` |
| GET | `/api/v1/orders/my-cancellations` | Customer | `page`, `limit` |
| GET | `/api/v1/orders/:id/cancellation-history` | Customer, admin | |
| POST | `/api/v1/seller/orders/:id/cancel` | Seller | `reason`, `description?`, `items?`, `requestId?` |
| POST | `/api/v1/seller/orders/:id/cancellation-request` | Seller | `decision` (`accept`, `decline`), `answer?` |
| GET | `/api/v1/seller/inventory/transactions` | Seller | `type`, `search`, `page`, `limit` |
| POST | `/api/v1/admin/orders/:id/cancel` | Admin | As for customers, and `override?` |
| POST | `/api/v1/admin/orders/:id/cancellation-request` | Admin | `fulfillmentId`, `decision`, `answer?` |
| PATCH | `/api/v1/admin/orders/:id/cancellations/:cancellationId/refund` | Admin | `status`, `reference?` |
| GET | `/api/v1/admin/cancellations` | Admin | `by`, `type` (`order`, `items`), `refund`, `from`, `to` (days in Bangladesh), `search` (order, product, customer or shop), `page`, `limit` |
| GET | `/api/v1/admin/cancellation-requests` | Admin | `status`, `page`, `limit` |
| GET | `/api/v1/admin/inventory/transactions` | Admin | `type`, `search`, `page`, `limit` |

`PATCH /api/v1/orders/:id/status` no longer accepts `cancelled`.

Reasons:

- Customer: `changed_mind`, `ordered_by_mistake`, `found_better_price`, `delivery_too_slow`, `wrong_product`, `payment_issue`, `other`
- Seller: `out_of_stock`, `unavailable`, `pricing_error`, `unable_to_fulfil`, `other`
- Admin: `fraud`, `payment_issue`, `policy_violation`, `customer_request`, `seller_dispute`, `unavailable`, `delivery_issue`,
  `other`

Declining a request needs an `answer`, which the customer sees.

## Older orders and settings

No migration is needed. Older orders can be cancelled like new ones. Orders cancelled before this feature keep their old
reason but have no cancellation record, and the stock history starts with the first order after the update.

`ORDER_CANCEL_RATE_LIMIT` (60 per account per 15 minutes, customers and admins) is optional.

## Tests

`backend/test/cancellations.test.ts` runs everything twice: with and without transactions.

## Returns

Delivered items are not cancelled: customers return them instead, with their own steps, refund and stock movement. An admin can't cancel items that are in an open return. See [RETURNS.md](RETURNS.md).
