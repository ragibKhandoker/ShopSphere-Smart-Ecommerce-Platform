# Returns

Customers can send delivered items back from the order page. The shop that sent the package decides on the request,
and ShopSphere refunds the customer once the items are back. Before this feature the `returned` status existed, but
nothing ever set it: returns were handled by phone.

The code:
- Backend:
  - `services/returns.ts`: requesting, answering, the refund and the admin list;
  - `controllers/returnController.ts`;
  - `validators/returnValidator.ts`;
  - `models/Order.ts`: `returns[]`, `items[].returnedQuantity`, the return window and `publicReturn()`;
  - `services/inventory.ts` (`restockReturn`);
  - `services/orderNotifications.ts` and `views/notifications/index.ts` (notices and emails);
  - routes in `orderRoutes.ts`, `sellerRoutes.ts` and `adminRoutes.ts`.
- Shared types: `shared/src/returns.ts`.
- Frontend:
  - `components/orders/CustomerReturn.tsx` and `ReturnItemsDialog.tsx` (customer);
  - `ReturnHistory.tsx` and `ReturnActions.tsx` (all three roles);
  - `components/admin/ReturnList.tsx` (the **Returns** tab of `/admin/cancellations`);
  - `utils/returns.ts`;
  - `styles/returns.css`.
- Tests: `backend/test/returns.test.ts`.

## The steps

```
requested ──approve──▶ approved ──complete──▶ completed   (refund and stock follow)
    │                      │
    └──────reject──────────┴──────▶ rejected               (needs a note)
```

1. **Request.** On `/my-orders/:id` the customer chooses **Return items** for a delivered package. They pick the items
   and quantities and give a reason (damaged, defective, wrong item, not as described, size or fit, changed my mind,
   other). The reason "other" needs a description. One request covers one package.
2. **Answer.** The seller of the package answers on `/seller/orders/:id`. For ShopSphere's own products an admin
   answers on `/admin/cancellations?tab=returns`. An admin can also step in for any shop.
   - **Approve**: the customer is told to send the items back. Nothing is refunded yet.
   - **Reject**: possible while requested or approved. It needs a note, which the customer sees.
3. **Complete.** Once the items are back, the seller (or an admin) marks the return **received**. It must be approved
   first. By default the items go back in stock. Untick **Put them back in stock** for an item that came back damaged.
4. **Refund.** Completing creates a pending refund on the return. An admin sends the money outside ShopSphere (there is
   no payment gateway), then records it with **Update refund** (processing, refunded or failed), as with
   cancellations.

## Rules

- Only the customer's own order. The package must be `delivered`, and the request must come within the **return
  window**. The window is `RETURN_WINDOW_DAYS` days after the package was delivered: default 7, allowed 1 to 60. The
  page shows the last day (`fulfillments[].returnUntil`). Later requests are refused with *"Returns are possible for N
  days after delivery"*.
- Quantities are limited to what can still go back: delivered, minus cancelled, minus returned, minus what is already
  in an open request (requested or approved).
- A seller only ever sees and answers returns of their own package. Another shop's return answers *not found*.
- Sending the same request again (same `requestId`) changes nothing.
- An admin can't cancel items that are in an open return. The return must be finished first.

## Money

- **Refund amount** = value of the returned items − their share of the order's coupon, capped at what is still
  unrefunded. The coupon share is `floor(coupon × returned value ÷ value still kept)`. When nothing of the package is
  left, it is the whole remaining coupon.
  - Example: phone 1000 + watch 300 with a 10% coupon (130 off). Returning the phone refunds 1000 − 100 = **900**.
- The package's `discount` drops by the same share, and `items[].returnedQuantity` rises.
- When every item of the package came back, the package becomes `returned`. The order status is worked out again from
  its packages.
- `order.refundAmount` covers refunds of cancellations and returns. `paymentStatus` becomes `refunded` when every
  package is cancelled or returned and every refund is sent.
- Seller analytics ([SELLER_ANALYTICS.md](SELLER_ANALYTICS.md)) count a completed return like a cancellation with a
  refund: its value leaves the seller's revenue, and returned units are not "sold". Requested, approved and rejected
  returns change nothing.

## Stock

Completing with restock writes one `ORDER_RETURNED` inventory transaction per product (`return:<id>:<product>`,
written exactly once, even after a crash). It sets `returns[].stockRestoredAt`. Campaign units are not released: the
sale is over.

## Notifications

| Event | Who hears |
| --- | --- |
| Requested | The seller (admins for ShopSphere's products); the customer gets a copy |
| Approved, rejected, completed | The customer |
| Completed with a refund | Admins too, to send the money |
| Refund sent | The customer (`payment_refunded`) |

The types are `return_requested`, `return_approved`, `return_rejected` and `return_completed`, under the *Order updates*
setting. Emails go through the same outbox as order emails.

## API

| Method | Path | Who | Body |
| --- | --- | --- | --- |
| POST | `/api/v1/orders/:id/returns` | Customer (own order) | `{ fulfillmentId, items: [{ productId, quantity }], reason, description?, requestId? }` |
| PATCH | `/api/v1/seller/orders/:id/returns/:returnId` | Seller of the package | `{ decision: 'approve' \| 'reject' \| 'complete', note?, restock? }` |
| PATCH | `/api/v1/admin/orders/:id/returns/:returnId` | Admin | same |
| PATCH | `/api/v1/admin/orders/:id/returns/:returnId/refund` | Admin | `{ status: 'processing' \| 'refunded' \| 'failed', reference? }` |
| GET | `/api/v1/admin/returns?status=all\|requested\|approved\|rejected\|completed&page=&limit=` | Admin | — (`open` counts requested + approved) |

Each answer is written to the audit log as `order.return_updated`. Requests are limited like cancellations
(`ORDER_CANCEL_RATE_LIMIT`, `SELLER_ORDER_RATE_LIMIT`).

The admin list has one index, `{ 'returns.status': 1, 'returns.at': -1 }`, which is sparse.
