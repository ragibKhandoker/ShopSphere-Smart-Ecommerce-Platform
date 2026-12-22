# Push notifications (Firebase Cloud Messaging)

Customers, sellers and admins can turn on push notifications on each browser they use. After that, everything that
reaches their inbox ([NOTIFICATIONS.md](NOTIFICATIONS.md)) also appears as a system notification, even while
ShopSphere is closed. A click opens the page the notification is about.

| Who | Where they turn them on |
| --- | --- |
| Customers, sellers | **Notification settings** (`/settings/notifications`), *Push notifications* section |
| Admins | Their notifications page (`/account/notifications`), at the top |

Without Firebase credentials push notifications are off. The section then says "Not available yet", and the inbox,
live updates and emails work as before.

## How it works

```
business operation saved (order shipped, new review, …)
  └─ notify() / notifyMany()            services/notifications.ts
       1. in-app preference allows it?     (no → nothing, as before)
       2. saved in the Notification collection   (unique key: a second report saves nothing)
       3. live to open tabs                (Socket.IO, as before)
       4. pushInBackground()              services/pushNotifications.ts, never awaited, never throws
            └─ active devices of the account, whose session is still signed in
                 └─ Firebase Admin SDK sendEachForMulticast, 500 tokens per call
                      ├─ delivered      → lastSuccessAt
                      ├─ token gone     → device switched off (invalid_token)
                      └─ other failure  → lastFailureAt, lastError (the code only); tried again next time
```

- **Inbox first.** A push is only ever sent for a notification that was saved. If Firebase is down or refuses, the
  notification is still in the inbox and the bell.
- **No duplicates.** The notification's key makes a repeated event a no-op, so it is pushed once. In the browser,
  a visible tab shows it in the page instead of the system (below), and the system notification's tag is the
  notification id, so a repeat replaces the first.
- **Same preferences.** Whatever is switched off *In-app* on the settings page is not pushed either. What is always
  delivered (security alerts, admin work) is always pushed.
- **Same roles.** A push goes to the accounts `notify` was called for: admin notifications to active admins only,
  seller notifications to the seller, and so on. Nothing new decides who gets what.

### What is pushed

Every notification type in [NOTIFICATIONS.md](NOTIFICATIONS.md). For the events asked for:

| Who | Event | Notification type |
| --- | --- | --- |
| Customer | Order placed, confirmed, processing, packed, shipped, out for delivery, delivered, cancelled | `order_*` |
| Customer | Back in stock; price drop or low stock of a cart/wishlist item | `back_in_stock`, `price_drop`, `saved_low_stock` |
| Customer | A seller answers their question; a new chat message | `question_answered`, `new_message` |
| Customer | Promotional offers (only for those who switched them on) | `promotion` |
| Seller | New order; customer asks to cancel; order cancelled | `new_order`, `cancel_requested`, `order_cancelled` |
| Seller | Low stock, out of stock | `low_stock`, `out_of_stock` |
| Seller | New review; new question; payment recorded | `new_review`, `new_question`, `payment_received` |
| Admin | New seller application (new) | `seller_applied` |
| Admin | New order, cancellation request, delivery failed, payment confirmed | `new_order`, `cancel_requested`, `order_delivery_failed`, `payment_received` |

Not in ShopSphere, so not pushed: product approval (shops are approved, not single products), customer complaints
(no complaint system), payment failed or pending (cash on delivery only). If one of these is added, calling
`notify()` for it is all it takes: the push comes with it.

## Firebase Console setup

1. <https://console.firebase.google.com> → **Add project** (Google Analytics is not needed).
2. **Project settings → General → Your apps → Web (`</>`)**: register a web app (no Hosting). Copy `apiKey`,
   `authDomain`, `projectId`, `messagingSenderId` and `appId` into the frontend variables below.
3. **Project settings → Cloud Messaging**: make sure *Firebase Cloud Messaging API (V1)* is enabled. Under
   **Web configuration → Web Push certificates** press **Generate key pair** and copy the key into
   `VITE_FIREBASE_VAPID_KEY`.
4. **Project settings → Service accounts → Generate new private key**: a JSON file downloads. It is a secret: keep it
   out of git and out of the frontend. Put it in the backend variables below.
5. Restart the API. It prints `✅ Push notifications: Firebase is set up.` (or why not).

## Environment variables

**Backend** (`backend/.env`, see `backend/.env.example`), server only:

| Variable | |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` | The service account JSON, as it is or base64 encoded (handy for hosts that dislike multi-line values). Or instead: |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | The three fields of that file. Keep `\n` in the private key as in the file. |
| `PUSH_NOTIFICATIONS=off` | Stop sending pushes without removing the credentials. |
| `PUSH_DEVICE_RATE_LIMIT` (30), `PUSH_TEST_RATE_LIMIT` (5) | Device registrations/removals and test pushes per account per 15 minutes. |

**Frontend** (`frontend/.env`, see `frontend/.env.example`). These are public by design: they name the project and
only let a browser ask for its own token.

`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
`VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY`. Vite reads them at build time: rebuild (or restart `npm run dev`)
after changing them, and set them in the host's settings (Vercel → Environment Variables) for production.

## The browser side

**Service worker:** `frontend/public/firebase-messaging-sw.js`, served at `/firebase-messaging-sw.js` and registered
with Firebase's usual scope `/firebase-cloud-messaging-push-scope` (it handles no page requests). It loads no script
(Firebase's neither), which keeps the strict CSP: `worker-src 'self'`.

- **Push while a tab of the shop is visible:** the worker shows nothing and tells the tab. The tab asks for the unread
  count as usual and shows a toast and the bell's count; if the same notification also came live over Socket.IO, the
  tab knows its id and shows it once.
- **Push while no tab is visible:** a system notification with the title, text, `push-icon-192.png`, the
  monochrome badge `push-badge-96.png`, and `tag` = notification id.
- **Click:** the URL is checked again (a path of this site only). An open tab is focused and moves there; otherwise a
  new window opens at that page.

**Firebase web SDK** (`firebase` package) is loaded only when push notifications are turned on or checked, never on
pages that don't need them (`utils/pushNotifications.ts`, separate chunks). It is used for `getToken` and
`deleteToken` only.

**States on the settings page** (`components/notifications/PushNotificationSettings.tsx`):

| State | When | What the user can do |
| --- | --- | --- |
| Not enabled | Not on in this browser | **Enable on this device** (the browser asks for permission if it never did) |
| Permission required | The browser's question was closed without an answer, or permission was reset | **Enable** again |
| Enabled | This browser's device is registered | **Send a test**, **Disable on this device**, remove other devices |
| Permission denied | The site is blocked in the browser | How to allow it in the browser; it is never asked again |
| Unsupported browser | No Web Push (e.g. Safari on iPhone outside a Home Screen app) | Explained |
| Needs HTTPS | Not a secure context | Explained |
| Not available yet | No Firebase settings in the frontend or the backend | Explained |

The section also lists every device that gets them (name, added, last delivered, last failure) and the result of the
last set-up in this browser.

**Token life cycle:**

- *Refresh:* at every visit of a signed-in account that turned them on here, `syncPush` asks Firebase for the token
  (Firebase renews it when needed) and registers it again only if it changed or the session is new.
- *Permission taken away* in the browser settings: the device is switched off on the server at the next visit.
- *Sign out* (and *sign out everywhere*): the device is switched off on the server and the browser token deleted
  before the session ends. The account is remembered in `ss_push`, so after the next sign-in here push notifications
  come back on without a question. Another account signing in on this browser does not inherit them.
- *Session ended elsewhere* (expired, revoked, account closed): every device belongs to the session that registered
  it. Before sending, devices whose session has ended are switched off (`signed_out`). Nothing reaches a browser that
  is no longer signed in, even if it never said goodbye.

## API

All under `/api/v1/notifications/push`, all need an access token. The account and its session come from the token
only: there is no way to name another account.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/v1/notifications/push` | | `{ push: { configured, devices[] } }` |
| `POST /api/v1/notifications/push/devices` | `{ token, platform: "web" \| "android", deviceName? }` | `201 { device, push }`. `503 PUSH_NOT_CONFIGURED` without Firebase. Rate limited. |
| `DELETE /api/v1/notifications/push/devices/:deviceId` | | `{ push }`. `404` for a device of another account (or already off). Rate limited. |
| `POST /api/v1/notifications/push/test` | | `{ message, sent, failed }`. `409 PUSH_NO_DEVICES`, `503 PUSH_NOT_CONFIGURED`. 5 per 15 minutes. |

A device is `{ id, platform, deviceName, current, createdAt, lastUsedAt, lastSuccessAt, lastFailureAt }`; `current`
is true for the device of the session asking. The token itself is never sent back.

**Validation:** `token` 20–4096 characters of letters, digits and `_ : - .`; `platform` `web` or `android`;
`deviceName` plain text up to 60 characters (for `web` the server names it from the User-Agent, e.g.
"Chrome on Windows"). Unknown fields, `userId` included, are refused (`400`).

**Rules of the device table** (`models/PushDevice.ts`): one row per token. Registering a token that another account
had moves it (one browser, one account). A new token for the same session and platform replaces the old one
(`replaced`). At most 10 active devices per account (the oldest goes, `too_many`). Rows switched off are deleted
90 days later.

### Postman

Sign in first (`POST /api/v1/auth/login`) and use `data.accessToken` as *Bearer Token*.

```http
GET {{api}}/api/v1/notifications/push
Authorization: Bearer {{accessToken}}
```

```http
POST {{api}}/api/v1/notifications/push/devices
Authorization: Bearer {{accessToken}}
Content-Type: application/json

{ "token": "<FCM registration token from a browser or the Android app>", "platform": "android", "deviceName": "Pixel 8" }
```

```http
POST {{api}}/api/v1/notifications/push/test
Authorization: Bearer {{accessToken}}
```

```http
DELETE {{api}}/api/v1/notifications/push/devices/<device id from GET>
Authorization: Bearer {{accessToken}}
```

A real token is needed for a real delivery: copy it from a browser where push notifications are on
(DevTools → Application → Local storage → `ss_push` → `token`), or from the Android app's log.

## The message

What Firebase carries, all strings (`views/notifications/push.ts`):

```json
{ "notificationId": "…", "type": "order_shipped", "title": "Your order has shipped", "body": "…", "url": "/my-orders/…", "entityId": "<order or product id>" }
```

- Web: a **data-only** message (`webpush.headers`: `Urgency: high`, `TTL: 86400`). The service worker decides how to
  show it, which is how a visible tab avoids a second, system copy.
- Android: the same `data`, plus `android.notification` with channel `shopsphere_updates`, `tag` = notification id
  and `clickAction` `OPEN_SHOPSPHERE_LINK`, priority high.
- **Nothing private on a lock screen:** messages never contain addresses, phone numbers or customer names (the
  inbox's own rule). For security alerts, data exports, profile and email changes the text is only "Open ShopSphere to
  see the details", and a chat message only says there is one.
- **URLs:** only a path of this site (`/…`, not `//…`, no scheme, at most 300 characters). Anything else becomes
  `/account/notifications`. The service worker and the page check it again before opening it.

## Security

- The service account is read on the server only, from the environment; it is never logged or sent anywhere.
- Every endpoint needs a signed-in account; devices are read, added and removed only for the account in the token.
  Another account's device answers `404`.
- Input is validated (Zod, strict objects). Registration and test pushes are rate limited per account.
- Delivery errors are logged with Firebase's error code only: no token, no message text.
- The frontend only sees public Firebase values. CSP: `worker-src 'self'`, and `connect-src` allows exactly
  `https://firebaseinstallations.googleapis.com` and `https://fcmregistrations.googleapis.com`
  ([SECURITY_HEADERS.md](SECURITY_HEADERS.md)). After changing `security-headers.mjs`, `npm run headers:write`
  updates `vercel.json`.

## Errors

| Situation | What happens |
| --- | --- |
| No credentials / `PUSH_NOTIFICATIONS=off` | Nothing is sent; the settings section says "Not available yet"; `503` on register and test |
| Firebase can't start (bad key) | Logged once at the first push (first line of the error, no key); pushes off until restart |
| Firebase unreachable | `lastError: unavailable` on the devices; the notification is in the inbox; next notification tries again |
| Token unregistered or invalid | That device is switched off (`invalid_token`); the user sees it gone from the list |
| Permission denied | Explained on the page; never asked again |
| Unsupported browser / no HTTPS | Explained on the page; nothing breaks |
| Network failure while turning on | The page says so; the result is shown as "Last set-up … failed" |
| Sign out | Device switched off and token deleted before the session ends |
| Token refreshed | Registered again at the next visit |

## Local testing

- **HTTPS:** browsers only allow push on secure pages. `http://localhost` and `http://127.0.0.1` count as secure, so
  `npm run dev` works. Another address (a phone on the LAN, `http://192.168…`) needs HTTPS, e.g. a tunnel
  (`ngrok http 5173`) or the deployed site.
- Fill in both `.env` files, restart the API and Vite, sign in, open **Notification settings**, press **Enable on
  this device**, allow, then **Send a test**. Close the tab (or switch to another window) and place an order or send an
  admin message (`/admin/messages`) to see a system notification; click it to open its page.
- Windows/macOS must allow notifications for the browser itself (Windows: Settings → System → Notifications;
  macOS: System Settings → Notifications), or nothing appears even though everything worked.
- DevTools → Application → Service workers shows `firebase-messaging-sw.js`; its *Push* button sends a test message
  to the worker (it expects the JSON above under `data`).

## Android

There is no Android app in this repository, so none was created. The backend is ready for one:

1. Add the Android app in the same Firebase project (**Project settings → Your apps → Android**), download
   `google-services.json`, add `com.google.firebase:firebase-messaging`.
2. **Channel:** create a notification channel with id `shopsphere_updates` (importance high) at app start. Messages
   name it, so Android 8+ shows them on it.
3. **Permission:** on Android 13+ ask for `POST_NOTIFICATIONS` at runtime, ideally after the user presses an
   "Enable notifications" button, as on the web.
4. **Register:** after sign-in, `FirebaseMessaging.getInstance().token` → `POST /api/v1/notifications/push/devices`
   `{ token, platform: "android", deviceName: Build.MODEL }` with the user's access token.
5. **Token refresh:** in `FirebaseMessagingService.onNewToken` send the new token the same way (the old one is
   replaced for that session).
6. **Sign out:** `DELETE /api/v1/notifications/push/devices/:id` with the id from the register answer, then
   `FirebaseMessaging.getInstance().deleteToken()`.
7. **Click:** messages carry `clickAction` `OPEN_SHOPSPHERE_LINK`; give the activity that should open an intent
   filter for that action, read `url` from the extras and open it in the app (or a WebView of the site). Accept only a
   path starting with `/` (the server already guarantees it).
8. **Foreground:** while the app is open Android doesn't show notification messages; `onMessageReceived` gets the
   `data` and the app shows it itself (or refreshes its inbox).

## Tests

- `backend/test/push.test.ts` (29 tests; Firebase replaced by a stand-in that records what would be sent):
  registration and validation, another account's token and device, moving and replacing tokens, rate limit, not
  configured, a push after saving and only once, preferences respected, Firebase down (notification kept), dead
  tokens switched off, signed-out sessions skipped, Android block, batches of 500, role targeting, private texts,
  safe URLs, test push, admin seller application.
- Browser checks (Chrome, production build with the strict CSP enforced, Firebase web SDK replaced by a stand-in):
  every state of the section, turning on and off, the device list, test push, a push while the tab is visible (one
  toast, no system notification), a push with no tab open (system notification with icon, tag and link), unsafe
  links replaced, token renewal, sign out and back in, permission denied, admin and seller pages, phone and tablet,
  dark mode.

## Limitations

- **Real delivery through Google is not tested here:** it needs a Firebase project and its keys, which only the
  project owner can create. Until they are set, everything else works and push notifications show as not available.
- Safari on iPhone/iPad only allows Web Push to sites added to the Home Screen, which needs a web app manifest; the
  shop has none yet, so iPhones show "Unsupported browser".
- An admin message to many accounts goes out in batches of 500 tokens, one Firebase call each, one after the other; a
  very large one takes a while, in the background.
