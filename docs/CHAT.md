# Customer–seller chat

Customers ask shops about products and orders in real time; shops answer from the Seller Center.

| Who | Page | How they get there |
| --- | --- | --- |
| Customers | `/account/messages` (`/:conversationId`) | **Chat with seller** on a product page or a store page; **Messages** in the account menu and sidebar |
| Sellers | `/seller/messages` (`/:conversationId`) | **Customer messages** in the Seller Center; the notification bell |

Only customer accounts start conversations, and only with an approved, active shop. Admins have no chat. ShopSphere's
own products (no seller) show no chat button.

## How it fits together

```
browser ──REST /api/v1/chat──────────────▶ chatController ─┐
   │                                                    ├─▶ services/chat.ts ─▶ Conversation, Message (MongoDB)
   └──Socket.IO (the tab's one connection)▶ chatSocket ─┘           │
                                                                    ├─▶ realtime.ts: events to user:<id> rooms
                                                                    └─▶ notifications.ts: the bell
```

| Layer | File |
| --- | --- |
| Models | `backend/src/models/Conversation.ts`, `backend/src/models/Message.ts` (`User.lastSeenAt` for presence) |
| Rules and data | `backend/src/services/chat.ts` |
| REST | `backend/src/routes/chatRoutes.ts`, `controllers/chatController.ts`, `validators/chatValidator.ts` |
| Live events | `backend/src/sockets/chatSocket.ts` (registered in `config/socket.ts`) |
| Contract | `shared/src/chat.ts` |
| Frontend | `context/ChatContext.tsx`, `api/chatApi.ts`, `pages/MessagesPage.tsx`, `components/chat/*`, `styles/chat.css` |

The chat uses the same Socket.IO connection as the notifications (`api/socket.ts` shares it through `liveSocket`):
one connection per tab, authenticated with the access token, renewed with it.

## Data

**Conversation**: `participants`, `customer`, `seller`, `product` (what it was last about), `lastMessage`,
`lastMessageAt`, `lastMessagePreview` (140 characters), `lastSender`, `unreadCounts { customer, seller }`,
`status` (`active` | `closed`), `closedAt`, `closedBy`, timestamps.

- Unique index on `{ customer, seller }`: one conversation per pair, also when several tabs open it at once.
- Indexes `{ customer, lastMessageAt }`, `{ seller, lastMessageAt }`, `{ participants }`.

**Message**: `conversation`, `sender`, `receiver`, `content` (1–2000 characters), `type` (`text` | `image` |
`system`), `attachments` (for photos later; the API sends text only), `product`, `status` (`sent` | `delivered` |
`read`), `deliveredAt`, `readAt`, `clientId`, `createdAt`.

- `{ conversation, _id }` for paging; `{ receiver, status }` for what is waiting.
- `{ sender, clientId }` unique (when there is one): an app that sends again after a lost answer gets the message that
  was saved, not a second one.
- `system` lines ("Gadget House closed the conversation.") are never unread and have no ticks.

## REST API (`/api/v1/chat`, signed in)

| Method | Path | What |
| --- | --- | --- |
| GET | `/conversations?search=&filter=all\|unread&page=&limit=` | The account's conversations, newest first (20 a page). Customers search by shop name, sellers by customer name. Sellers only see conversations with a message. |
| POST | `/conversations` | `{ store? , productId?, sellerId? }`: opens the conversation with that shop, made the first time (201) or the one there is (200). With `productId` the seller comes from the product, and the product becomes what it is about. Customers only (403). Opens a closed one again. |
| GET | `/conversations/:id` | One conversation; for the seller with `customer { memberSince, ordersWithShop }`. |
| GET | `/conversations/:id/messages?before=&limit=` | 20 messages (oldest first), and `hasMore`; `before` = the oldest message id shown. |
| POST | `/conversations/:id/messages` | `{ content, clientId?, productId? }`. 201, or 200 for a `clientId` sent before. 409 when closed. |
| PATCH | `/conversations/:id/read` | Everything in it for the account is read. |
| PATCH | `/conversations/:id/close` | Either side. Nobody can write until the customer opens it again. |
| GET | `/unread-count` | `{ messages, conversations }` |

A conversation the account isn't in answers **404**, the same as one that doesn't exist.

## Live events (Socket.IO)

The browser sends (each with a callback answered `{ ok: true, … }` or `{ ok: false, code, message }`):

| Event | Payload | What |
| --- | --- | --- |
| `chat:join` | `{ conversationId }` | Opens it on this tab. The server checks the account is in it, then puts the socket in `chat:<id>`. |
| `chat:leave` | `{ conversationId }` | |
| `message:send` | `{ conversationId, content, clientId?, productId? }` | Same rules as the POST. |
| `message:read` | `{ conversationId }` | Same as the PATCH. |
| `typing:start` / `typing:stop` | `{ conversationId }` | Only in a joined conversation. |

The server sends:

| Event | To | Payload |
| --- | --- | --- |
| `message:new` | The receiver's tabs (with a callback: the acknowledgement) | `{ message, conversation }` |
| `message:sent` | The sender's tabs (and both sides for a system line) | `{ message, conversation }` |
| `message:delivered` / `message:read` | The sender's tabs | `{ conversationId, messageIds, status, at }` |
| `typing:update` | The other participant | `{ conversationId, userId, typing }` |
| `user:online` / `user:offline` | Everyone the account chats with | `{ userId, online, lastSeenAt }` |
| `conversation:updated` | Each side (read, closed, opened again) | `{ conversation }` as that side sees it |
| `unread:count` | The account's tabs (on connecting: with a callback) | `{ messages, conversations }` |

## Rules

- **Who.** The sender, the receiver and the seller always come from the access token and the conversation in the
  database, never from the request. Unknown fields (`senderId`…) are refused (400).
- **Saved first.** A message is saved, then the conversation is updated, then the events go out.
- **Delivered** only when an app of the receiver says it has it: it acknowledges `message:new`, loads the messages,
  loads the conversation list, or acknowledges the unread count when it connects. Nothing else marks it.
- **Read** when the receiver opens the conversation (and the tab is visible); a message arriving in an open
  conversation is read at once.
- **Ticks:** clock = sending, one tick = sent, two = delivered, two blue = read; a red mark with **Try again** when it
  failed (sent again with the same `clientId`, so never twice).
- **Typing** is never saved, passed on at most once a second, and stops by itself after 6 seconds or on sending.
- **Presence:** online from the first tab to 5 seconds after the last one closed (a reload or a renewed token isn't
  "offline"). `lastSeenAt` is saved then, and only shown to the people the account chats with.
- **Notifications:** one bell notification (`new_message`, key `chat:<conversation>:<message>`) for the first
  message the receiver hasn't read, none while they have the conversation open, none for the next ones. Reading the
  conversation marks it read. On the messages page there is no pop-up for it.
- **Spam:** 30 messages per account per minute (REST and live together, `CHAT_MESSAGE_RATE_LIMIT`), 600 chat changes
  per 15 minutes (`CHAT_WRITE_RATE_LIMIT`), and at most 100 live events per tab per 10 seconds.
- **Text only:** control characters become spaces (line breaks stay), at most 3 empty lines in a row, 2000
  characters. Shown with React as text (`white-space: pre-wrap`), never as HTML.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `CHAT_MESSAGE_RATE_LIMIT` | 30 | Messages per account per minute |
| `CHAT_WRITE_RATE_LIMIT` | 600 | Chat requests that change something, per account per 15 minutes |
| `CHAT_OFFLINE_AFTER_MS` | 5000 | How long after its last tab closed an account counts as offline |

The flood limit and presence are kept in the server's memory: right for one server. Several servers would need the
Socket.IO Redis adapter and a shared limit store.

## Tests

`backend/test/chat.test.ts` (REST and a real Socket.IO server), plus the shapes in `contracts.test.ts` and the
route checks in `validation.test.ts`:

```
cd backend
node --import ./test/useProjectTemp.ts --test --test-concurrency=1 test/chat.test.ts
```
