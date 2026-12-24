# Notifications

Every signed-in account has one inbox: the bell in the header shows how many are unread and the latest six, and the
Notification History page shows all of it.

| Who | Page |
| --- | --- |
| Customers, admins | `/account/notifications` |
| Sellers (what they sell and what they buy, together) | `/seller/notifications` |

## What creates one

Nothing is made up: each comes from something that was saved. Order events use the same list of waiting events
(`Order.pendingEmails`) as the emails, so a restart of the server loses none ([EMAIL.md](EMAIL.md)).

| Category | When | Who gets it | Where in the code |
| --- | --- | --- | --- |
| Orders | Order placed | Customer; each seller, about their own items; admins ("New order received") | `services/orderNotifications.ts` |
| Orders | Confirmed, processing, packed, shipped (with courier and tracking number), out for delivery, delivered | Customer | same |
| Orders | Delivery failed | Customer; admins, with the seller's note | same |
| Orders | Cancelled (all or part) | Customer, and the sellers who didn't do it themselves | same |
| Orders | Cancellation asked | Seller; admins; the customer gets a copy ("Cancellation request sent") | same |
| Orders | Cancellation approved (`cancel_approved`) / declined, with the answer as reason | Customer | same |
| Payments | Payment recorded; refund sent | Customer; for a payment also the sellers and admins ("Payment confirmed") | same |
| Products | A product reaches its low-stock threshold, or sells out, whatever changed the stock ([INVENTORY_ALERTS.md](INVENTORY_ALERTS.md)) | Seller | `services/stockAlerts.ts` |
| Products | Something in their cart or wishlist gets cheaper (`price_drop`) or is almost sold out (`saved_low_stock`), unless switched off ([CUSTOMER_ALERTS.md](CUSTOMER_ALERTS.md)) | Customer | `services/customerAlerts.ts` |
| Products | An admin changes, takes off sale, puts on sale or deletes the product | Seller | `productController.ts` |
| Products | An admin approves or rejects the shop | Seller | `adminSellerController.ts` |
| Account | Profile changed, email verified, security changes, sign-in from a new device | The owner | `services/accountNotifications.ts`, `userController.ts`, `emailVerificationController.ts` |
| Marketplace | Welcome, with the coupon; it starts the site tour ([ONBOARDING.md](ONBOARDING.md)). A new seller is told that the application is in | New member | `services/accountNotifications.ts` |
| Marketplace | Welcome to the Seller Community, starts the seller tour | Seller, when the shop is approved the first time | `services/welcome.ts` |
| Marketplace | New review, new follower | Seller | `services/reviews.ts`, `services/stores.ts` |
| Marketplace | New seller application (`seller_applied`), also when a rejected seller applies again; links to `/admin/sellers` | Admins | `services/accountNotifications.ts` (from `registrationController.ts`, `sellerController.ts`) |
| Marketplace | The first chat message the receiver hasn't read (one per unread streak, none while the conversation is open) | Customer or seller | `services/chat.ts` ([CHAT.md](CHAT.md)) |
| Promotions | Invitation sent, friend joined, referral coupon earned or about to expire ([REFERRALS.md](REFERRALS.md)) | Referrer; the friend for their own coupon | `services/referrals.ts`, `services/referralRewards.ts` |
| Promotions | An admin sends an offer or a discount from `/admin/messages` ([ADMIN_MESSAGES.md](ADMIN_MESSAGES.md)); links to `/messages/<id>` | The chosen audience (active accounts) who switched on *Promotional offers* | `services/adminMessages.ts` |
| System Updates | An admin sends any other message from `/admin/messages` (general, maintenance, product, order, payment, security, important) | The chosen audience, by the setting of its category | same |

The texts and links are in `backend/src/views/notifications/index.ts`. Admin notifications link to
`/admin/orders?order=<id>` (that order only) or `/admin/cancellations?tab=requests`, and reach active admins only,
with the key `<event key>:admin`. Their messages name the customer's city, never the name, address or phone.

**Order notification details.** Order notifications carry `details`: `status`, `previousStatus`, and when there is
one `courier`, `trackingNumber` and `reason` (cancellation or declined request). The card shows the order number
and the tracking number, and its button says **Track order**; a delivered order also offers **Rate your purchase**
(the order's items). The dropdown shows the order number and **View order**.

**Admin dashboard.** `components/admin/OrderNotificationsCard.tsx`: unread order notifications, cancellation
requests still waiting, the latest five. It updates when a notification arrives live, when the tab is opened again
and once a minute (a seller answering a request notifies no admin).

**Order details page.** `/my-orders/:id` loads the order again when a notification arrives live, so the timeline
and tracking change without a reload.

**Failures.** If a notification can't be saved, the event stays in `pendingEmails` and is tried again
(`queueMissedOrderEmails`); the key keeps it from coming twice. The order itself is already saved.

**Adding one:** add the type to `shared/src/notification.ts` and `NOTIFICATION_TYPES` in `models/Notification.ts`,
write its text in `views/notifications`, give it an icon in `NotificationIcon.tsx`, and call
`notify(userId, key, notice)` after the change was saved.

## Rules

- **Only what somebody wants.** `notify` and `notifyMany` leave out accounts that switched this kind off in the app;
  that counts as done (`true`). Which setting decides, and what is always delivered: [NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md).
- **Never twice.** `key` names the event and is unique per account. `notify` never throws: the order or the password
  has already been saved. `notifyMany(userIds, key, notice)` is the same for many accounts in one write
  (admin messages, `adminmsg:<id>`), and pushes each one live with that account's own unread count.
- **Only one's own.** The account comes from the access token. Somebody else's notification answers 404.
- **Deleting** hides it (`deletedAt`), so a late second report can't bring it back. The database removes it after 90 days.
- If the product or order was deleted, `gone` is true and `link` is null; the page says so.
- Links are pages of this site, written by the server. Messages hold no address, phone number, IP address or customer name.

## API

All need an access token. Errors look as everywhere ([API_CONTRACTS.md](API_CONTRACTS.md)).

| Method | URL | |
| --- | --- | --- |
| GET | `/api/v1/notifications` | `status` (all, unread, read), `category` (all, orders, payments, products, account, marketplace, promotions, system), `search` (title, message, order number or id), `from`, `to` (days, YYYY-MM-DD, Bangladesh time, both included), `sort` (newest, oldest), `page`, `limit` (10, at most 50). All filters work together. |
| GET | `/api/v1/notifications/unread-count` | `unread`, and `latest`: the newest one |
| GET | `/api/v1/notifications/stats` | `total`, `unread`, `read`, `today` (Bangladesh time), `byCategory` |
| PATCH | `/api/v1/notifications/:id/read`, `/:id/unread` | The notification and the new `unread` count |
| PATCH | `/api/v1/notifications/mark-all-read` | `updated`, `unread` |
| DELETE | `/api/v1/notifications/:id` | `unread` |
| DELETE | `/api/v1/notifications/clear-all` | `deleted`, `unread` |
| | `/api/v1/admin/messages`, `/api/v1/messages/:id` | Messages from admins: drafts, audiences, scheduling, delivery records. See [ADMIN_MESSAGES.md](ADMIN_MESSAGES.md). |

## The page

`/account/notifications` (`/seller/notifications` for sellers), `frontend/src/pages/NotificationHistoryPage.tsx`:

- Header with the total and unread counts, **Mark all as read** and **Clear all notifications** (asks first:
  `ClearAllConfirmationModal`).
- Tabs: All / Unread / Read, and the types: Orders, Payments, Account & Security, Promotions, System Updates
  (Products and Marketplace for sellers, or when there are such notifications).
- Search (title and description, also an order number) while typing, after a 0.4 s pause; a date range; newest or
  oldest first; 10, 20 or 50 per page. Every filter is in the URL, so they stay when paging and after "back".
- Each card: icon by type, title, message, relative time and the date, read state, a button to what it is about
  (View order, Review security, View offer...), mark as read or unread, delete. A button waits for the server
  before it works again, so repeated clicks send one request.
- Components in `components/notifications/`, the filters and paging in `hooks/useNotificationHistory.ts` and
  `utils/notifications.ts`.

## How new ones appear (live, Socket.IO)

The API server also runs Socket.IO, on the same port, at `/socket.io` (`config/socket.ts`). A signed-in tab
keeps one connection open (`frontend/src/api/v1/socket.ts`, `context/NotificationContext.tsx`).

```
something is saved (order shipped...) ──► notify(userId, key, notice)
                                            1. saved in MongoDB (a key it already has: stop, nothing is sent)
                                            2. io.to(`user:<id>`).emit('notification:new', { notification, unread })
browser tab(s) of that account ◄────────────┘   bell count, badge animation, list, page, toast; no reload
```

| Event (server → browser) | Payload | When |
| --- | --- | --- |
| `notification:new` | `{ notification, unread }`: the same fields as `GET /api/v1/notifications` | A new one was saved for this account |
| `notification:count` | `{ unread }` | One was read, unread or deleted, or all of them (keeps the other tabs right) |

The browser sends no events. Types: `NotificationServerEvents` in `shared/src/notification.ts`.

**Signing in to the socket.** The browser sends its in-memory access token as `auth: { token }`. The handshake
is checked exactly like an API request (`authenticateAccessToken` in `authMiddleware.ts`): signature, expiry,
account still there and active, session not signed out. A refused connection's error message is the reason
(`NO_TOKEN`, `TOKEN_EXPIRED`, `TOKEN_INVALID`, `SESSION_REVOKED`, `ACCOUNT_DISABLED`, `USER_NOT_FOUND`).

**Rooms.** The server puts each connection in `user:<id>` and `session:<id>`, from the verified token. There is
no event to join or leave a room, so nobody can listen to somebody else's. Nothing about the account (email,
phone, IP) is in any event.

**Token renewal and sign-out.** The server closes a connection when its access token expires (15 minutes); the
browser renews the token with the refresh cookie and connects again. Signing out (this device, all devices, a
device or a session from the security page, a password change) closes that session's connections at once. If
the session is over, the browser signs out as it does for an API call.

**Offline, reconnecting, several tabs.** Notifications are saved before they are sent, so nothing is lost while
a tab is closed. On every (re)connect the tab asks for the unread count again and shows one message for what it
missed; a reconnect never creates a notification. Each tab remembers the ids it announced, so the same one is
never shown twice in a tab. Every open tab gets the event (each has its own bell).

**Fallback.** While the live connection is down (e.g. a proxy without WebSocket support) the tab asks for the
unread count every 30 seconds, when it is opened again and when another page is opened, as before.

**Production.** Several API instances need the Socket.IO Redis adapter (`@socket.io/redis-adapter`), or an
event reaches only the browsers connected to the instance that saved it. The host must allow WebSocket
upgrades (Render does). The frontend connects to `VITE_API_URL` when that is set, otherwise to its own origin;
in development Vite forwards `/socket.io` to the API. Allowed origins are those in `CLIENT_URL`.

## Push notifications

Every notification saved by `notify` or `notifyMany` is also pushed, in the background, to the browsers and phones on
which the account turned push notifications on (Firebase Cloud Messaging). Saving comes first, so Firebase being down
loses nothing; the key keeps a push from going out twice; the account's in-app settings decide about pushes too.
Setup, API and rules: [PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md).

## Not there

- Payments are cash on delivery only, so there are no "payment failed" or "payment pending" events. A payment gateway
  would push its event to `pendingEmails`.
- Products are not approved one by one: the shop is.
- What happened before this was added has no notifications.

Optional settings: `NOTIFICATION_WRITE_RATE_LIMIT` (600 changes per account per 15 minutes). Admin messages have
their own (`MESSAGE_SEND_RATE_LIMIT` and others: [ADMIN_MESSAGES.md](ADMIN_MESSAGES.md)).
Tests: `backend/test/notifications.test.ts`, `backend/test/realtime.test.ts` (live), `backend/test/push.test.ts` (push).

## COD checks

`cod_verification_required`, `cod_confirmation_requested`, `cod_order_approved` and `cod_order_rejected` go to customers about their own cash on delivery orders. None of them mentions a score or a risk level. `cod_risk_alert` goes to admins. See [COD_RISK.md](COD_RISK.md).

## Moderation queue

`listing_checking` tells a seller their new or resubmitted listing is being checked, and `listing_suspended` that an
admin took it off the shop (it can't be turned off in the settings). `moderation_alert` goes to admins: a critical
listing, a check that failed for good, a backlog, a stuck queue or repeated AI failures, each sent once per key. None of
them shows a score or the AI's findings to sellers. See [AI_MODERATION_QUEUE.md](AI_MODERATION_QUEUE.md).

## Flagged chats

`chat_flag` goes to admins who may see that flag: a new high or critical one, one given to them, an escalation to their
team, an overdue review. It never names the customer or quotes the conversation. See [FLAGGED_CHATS.md](FLAGGED_CHATS.md).
