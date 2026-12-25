# 🛒 ShopSphere — MERN E-commerce

| Layer    | Tech                                   | Folder      | Port |
| -------- | -------------------------------------- | ----------- | ---- |
| Frontend | React.js (Vite)                        | `frontend/` | 5173 |
| Backend  | Node.js + Express.js                   | `backend/`  | 3000 |
| Database | MongoDB Atlas (via Mongoose)           | —           | —    |

## Setup

```bash
# 1. Backend
cd backend
npm install
cp .env.example .env      # then put your MongoDB Atlas URI in MONGODB_URI
npm run dev               # http://localhost:3000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev               # http://localhost:5173
```

On startup the backend fills an **empty** database with the demo store automatically
(set `AUTO_SEED=false` to turn this off). `npm run seed` resets the demo data at any time.

In development, Vite forwards every `/api/*` request to `http://localhost:3000`, so the
frontend needs no extra config. In production set `VITE_API_URL` (see `frontend/.env.example`).

## Email sign-up (OTP)

New accounts (customer or seller) are created only after the 6-digit code emailed at sign-up
is entered on `/verify-email`. The codes go out over SMTP, so fill the `EMAIL_*` variables in
`backend/.env` (see `.env.example`). For Gmail: turn on 2-Step Verification, create an App
Password (Google Account > Security > App passwords), then use `EMAIL_HOST=smtp.gmail.com`,
`EMAIL_PORT=587`, `EMAIL_USER=<your gmail>`, `EMAIL_PASS=<the app password>`. On startup the
backend prints `Email: ✅ SMTP ready` when the login works.

| Endpoint | Body | Result |
| -------- | ---- | ------ |
| `POST /api/v1/auth/register` | name, email, password, confirmPassword, accountType (`buyer`/`seller`), phone, shopName, businessType | `202` + `verification { email, ticket, expiresIn, resendIn }` |
| `POST /api/v1/auth/verify-otp` | email, ticket, otp | `201` + `data { accessToken, user }` + refresh cookie |
| `POST /api/v1/auth/resend-otp` | email, ticket | `200` + new `verification` (60 s cooldown) |

Forgot password (`/forgot-password` page) uses the same SMTP settings:

| Endpoint | Body | Result |
| -------- | ---- | ------ |
| `POST /api/v1/auth/forgot-password` | email | `200` + generic message + `verification` (same reply for unknown emails; also the "resend") |
| `POST /api/v1/auth/verify-reset-code` | email, code | `200` + `data { resetToken }` (10 min, one use) |
| `POST /api/v1/auth/reset-password` | resetToken, newPassword, confirmPassword | `200`; every device signed out, confirmation emailed |

Two-step sign-in is optional, per user (**Password & security** in the account). With it on, `POST /api/v1/auth/login`
answers `202` with a challenge and emails a code; the session starts in `POST /api/v1/auth/two-factor/verify`.
Endpoints, limits and security: [docs/TWO_FACTOR.md](docs/TWO_FACTOR.md).

After 5 wrong passwords in a row, password sign-in for that account pauses for 15 minutes (`423`), and the owner gets an
email: [docs/ACCOUNT_LOCKOUT.md](docs/ACCOUNT_LOCKOUT.md).

A sign-in from a new browser is also emailed to the owner, who can revoke devices under **Password & security**:
[docs/DEVICES.md](docs/DEVICES.md).

## Emails

Customers get a welcome email, order confirmation, shipping (with tracking), delivered / cancelled, refund, payment receipt
and security alerts, through a queue with retries and no duplicates. Preview them with
`npm run email:preview` in `backend`. Setup, rules and testing: [docs/EMAIL.md](docs/EMAIL.md).

## Admin product management (photos: Cloudinary + local fallback)

Admins manage every product at `/admin/products` (list, search, filters) and
`/admin/products/new` / `/admin/products/:id/edit` (details, prices, stock, up to 5 photos with
drag-and-drop, main photo, reorder, replace, remove). Photos go to **Cloudinary**: put
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` in `backend/.env`.
Without them (or when Cloudinary fails) photos are saved in `backend/uploads/products` instead
(`ENABLE_LOCAL_FALLBACK`), which in production needs a persistent disk.
Full API, setup and storage rules: [docs/PRODUCTS.md](docs/PRODUCTS.md).

## Categories and sub-categories

Admins manage the category tree at `/admin/categories`; the menus, `/category/...` pages, filters and product
forms follow it. Rules and full API: [docs/CATEGORIES.md](docs/CATEGORIES.md).

## Brands

`/brands` lists every brand and `/brand/<slug>` shows one with all its products, filters and sorting. Admins manage
them at `/admin/brands`. Products added before this list: run `npm run create-brands` in `backend` once. Rules and full
API: [docs/BRANDS.md](docs/BRANDS.md).

## Sharing products

**Share product** on every product page: Facebook, WhatsApp, X, Telegram, email or a copied link, for guests too. Shared
links show the product's photo, name and price. How it works, deployment and testing:
[docs/PRODUCT_SHARING.md](docs/PRODUCT_SHARING.md).

## Back-in-stock notifications

Sold-out products show **Notify Me When Available**, for customers and guests. When the stock goes from 0 to something,
everyone waiting gets one email automatically. Customers see their requests at `/account/stock-notifications`. How it
works and full API: [docs/STOCK_NOTIFICATIONS.md](docs/STOCK_NOTIFICATIONS.md).

## Low-stock and sold-out alerts

Sellers get a notification and an email when a product reaches its low-stock threshold and when it sells out, whatever
changed the stock. **Seller Center → Inventory alerts** lists what needs restocking. How it works and full API:
[docs/INVENTORY_ALERTS.md](docs/INVENTORY_ALERTS.md).

## Price-drop and low-stock alerts for customers

Customers are told (live, in the bell and by email) when something in their cart or wishlist gets cheaper or is almost
sold out. **Account → Notification settings** switches them on and off. A signed-in customer's cart also follows them to
other devices. How it works and full API: [docs/CUSTOMER_ALERTS.md](docs/CUSTOMER_ALERTS.md).

## Notification settings

Customers and sellers choose for every kind of news whether it comes in the app, by email, both or not at all
(`/settings/notifications`). Offers are off until somebody asks for them; changes to a password or email address are
always reported. How it works and full API: [docs/NOTIFICATION_PREFERENCES.md](docs/NOTIFICATION_PREFERENCES.md).

## Push notifications

Customers, sellers and admins can get their notifications as browser push notifications through Firebase Cloud
Messaging, even when the site is closed: **Notification settings → Push notifications** (admins: the notifications
page). Firebase project setup, environment variables, API and Android notes: [docs/PUSH_NOTIFICATIONS.md](docs/PUSH_NOTIFICATIONS.md).

## Search

Product suggestions while typing, recent searches (in the account, or in the browser for guests) and popular searches
counted from real ones. Rules and full API: [docs/SEARCH.md](docs/SEARCH.md).

## Seller stores

Every approved seller has a public page at `/store/:slug` with real statistics, products, reviews by verified buyers and
a Follow button. Rules and full API: [docs/STORES.md](docs/STORES.md).

## Seller orders

Sellers move their own part of each order from pending to delivered, or cancel it, at `/seller/orders`. Customers follow
each package. Statuses, payment and full API: [docs/SELLER_ORDERS.md](docs/SELLER_ORDERS.md).

## Seller store analytics

At `/seller/analytics`, sellers see their sales, orders, average order value, platform fees and net earnings for a
period (today to this year, or custom dates), compared with the period before. The page also has a sales chart, orders
by status, a financial breakdown, top products and recent orders.

Everything is counted on the server from the shop's own part of real orders. The platform commission is set by admins at
`/admin/sellers` (0% until set), and each order keeps the rate it was placed with. Formulas, refunds and API:
[docs/SELLER_ANALYTICS.md](docs/SELLER_ANALYTICS.md).

`/seller/analytics/advanced` goes deeper:
- **Category performance:** sales, units, orders and share for each category.
- **Busy hours:** a Saturday-to-Friday grid of 3-hour slots, in Bangladesh time.
- **Order locations:** orders by division, district and city, on a map with one marker per district. Customers'
  addresses are never shown.
- **Customer growth:** new, returning and repeat customers.

Every section has a CSV export. Details: [docs/SELLER_ADVANCED_ANALYTICS.md](docs/SELLER_ADVANCED_ANALYTICS.md).

`/seller/analytics/performance` shows how each product does:
- **Best sellers and top performers:** units, orders, revenue, share, return rate and growth, plus a chart that
  compares up to five products.
- **Cancellation rate:** of the orders placed in the period, broken down by who cancelled, why, product and status.
- **Return rate:** units and orders that came back (completed returns only), requests by status, and refunds.
- **Promotions:** orders with a ShopSphere coupon or campaign price against the rest, and what each promotion took off.

Every section has its own filters and a CSV export. Details:
[docs/SELLER_PERFORMANCE_ANALYTICS.md](docs/SELLER_PERFORMANCE_ANALYTICS.md).

`/seller/analytics/product-discovery` shows how shoppers find the shop's products:
- **Failed searches:** searches related to the shop that found nothing, with frequency, unique searchers, trend and
  products that could match better. Admins see failed searches, most viewed and most wishlisted products for the whole platform at `/admin/product-analytics`.
- **Most viewed products:** counted views and unique viewers, by source and device, with units sold and an estimated
  conversion.
- **Most wishlisted products:** active entries, additions and removals, and wished-for products that are low in stock
  or don't sell.

Events are anonymised, deduplicated and deleted after a set time. Details:
[docs/PRODUCT_DISCOVERY_ANALYTICS.md](docs/PRODUCT_DISCOVERY_ANALYTICS.md).

## Cancelling orders

Customers, sellers and admins can cancel orders or single items, each within their own rules. Stock goes back by itself
exactly once, refunds are tracked separately, and everything stays in a history:
[docs/CANCELLATIONS.md](docs/CANCELLATIONS.md).

## Returns

Customers can ask to return delivered items within `RETURN_WINDOW_DAYS` (7 by default) from the order page. The shop
approves or rejects the request and marks the items received. The stock goes back, and ShopSphere refunds the price
less the coupon share: [docs/RETURNS.md](docs/RETURNS.md).

## Notifications

Orders, payments, stock, reviews, followers and account changes notify the right customer or seller: a bell in the
header and a history with filters, search and read/unread. They arrive live over Socket.IO (same port as the API,
signed in with the access token): no reload needed. Events, rules, API and socket events: [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md).

## Admin Messages

Admins write to users from `/admin/messages`: an in-app notification, an email or both, to everyone, a role, a group
(active or inactive customers, recent buyers, customers with or without orders, approved sellers) or accounts picked one
by one. Save drafts, preview the notification and the email, see how many people each channel reaches, then send now
or schedule it (sent once, by the server). Every recipient's delivery is recorded per channel, failed ones can be
retried, and everybody's notification settings are respected. Recipients open the whole message at `/messages/<id>`.
Details: [docs/ADMIN_MESSAGES.md](docs/ADMIN_MESSAGES.md).

## Wishlist

Saved per account in MongoDB: hearts on every product, `/wishlist` with sorting and pages, add to cart.
Rules and full API: [docs/WISHLIST.md](docs/WISHLIST.md).

## Coupons and promo codes

New members get a personal coupon (10% off by default) by email and under **My coupons**, and use it at checkout.
Admins also make promo codes for everyone (percentage, fixed amount or free shipping, with dates and limits), and see
how they are used, at `/admin/coupons`. Rules and full API: [docs/COUPONS.md](docs/COUPONS.md).

## Refer a friend

Customers invite friends by email or with their own link (`/account/refer-a-friend`). The friend gets a coupon for joining,
the customer one after the friend's first qualifying order. Daily limits, and `/admin/referrals` for the rules and anything
suspicious. How it works and full API: [docs/REFERRALS.md](docs/REFERRALS.md).

## How It Works guides

`/how-it-works` leads to a step-by-step guide for customers and one for sellers, with a checklist and questions and answers.
Progress is saved in the account; guests keep it in their tab. Details and API: [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

## Welcome and site tour

New customers are welcomed with a notification, an email and a dialog, and can take an 8-step tour of the real pages; new sellers get theirs when the shop is approved. A setup checklist on each dashboard shows how complete the profile or the store is. Details and API: [docs/ONBOARDING.md](docs/ONBOARDING.md).

## Profile setup

The account overview shows how complete the profile is, what is missing, and a form for each missing part.
What counts, and the API: [docs/PROFILE.md](docs/PROFILE.md).

## Installable app (PWA)

ShopSphere installs from the browser as an app (home-screen icon, its own window) and opens offline once visited:
a service worker built at `npm run build` saves the app's shell, never account data; an update waits for the
customer's **Update now**. Install button on the homepage, in the account menu and the footer (instructions on
iPhone / iPad). No new dependency or setting. Details, caching rules and how to check it: [docs/PWA.md](docs/PWA.md).

## Error monitoring (Sentry)

Crashes and unexpected failures are reported to Sentry from both sides, once `SENTRY_DSN` (backend) and
`VITE_SENTRY_DSN` (frontend) are set; without them nothing is sent and nothing changes. A page or part of a page that
crashes shows a friendly screen with **Try again** and **Go to the homepage** instead of a blank app, and the
customer gets a reference (the report's id) only when a report was really made. Reports carry the account's id and
role, never email, name, address, tokens, cookies or form contents; expected answers (wrong input, signed out,
offline) are never reported. Performance traces for a share of visits, releases per deploy, source maps uploaded
from CI only. Setup, dashboard and alerts: [docs/MONITORING.md](docs/MONITORING.md).

## Database maintenance (clean-up and backups)

Admins open **Database maintenance** (`/admin/database`). It has two tabs:

- **Data clean-up**: each task (expired sessions and codes, old read notifications, orphaned wishlist and cart
  entries, abandoned photo uploads, expired coupons as a report only) is previewed first. A preview only counts. The
  task then runs from that preview after a confirmation; retention and automatic runs are set per task.
- **Database backup**: full or selective backups, compressed and encrypted (AES-256-GCM with
  `BACKUP_ENCRYPTION_KEY`). They are stored in a private server folder or as private Cloudinary files, and verified as
  soon as they are written. Backups can be scheduled daily, weekly or monthly in any time zone. Retention is shown as
  a preview before anything is removed. Backups can be downloaded, protected and deleted with safeguards. A restore
  needs the typed backup id, takes a backup of the current data first, uses maintenance mode and runs a health check.

Every action is recorded in the audit log, and only admins can use any of it. Command line: `npm run db:maintenance`.
Details, restore procedure and deployment: [docs/DATABASE_MAINTENANCE.md](docs/DATABASE_MAINTENANCE.md).

## API contracts (shared types)

The request and response types of the API live in `shared/` and are used by both the backend and the frontend, so the
two can't drift apart. How to use and extend them: [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md).

## Request validation

Every request with input is checked against a Zod schema before its controller runs; unknown fields are refused.
Adding a schema to a new endpoint: [docs/VALIDATION.md](docs/VALIDATION.md).

## Architecture (MVC)

```
shared/src/                    # API contract: types only, used by both sides (@shopsphere/shared)
backend/                       # Model + Controller
  server.js                    # entry: connects to Atlas, starts Express
  src/
    app.js                     # Express app, middleware; mounts routes/index.ts at /api
    config/db.js               # MongoDB Atlas connection
    models/                    # M: User, Product, Category, Brand, Wishlist, Review, StoreFollow, StoreVisit, Banner, Testimonial, Subscriber
    controllers/               # C: request handling / business logic
    routes/                    # URL -> controller mapping only
      index.ts                 #   everything under /api: versions, saved picture URLs, old unversioned paths
      v1/index.ts              #   API v1: every module's router by its path under /api/v1 (V1_MOUNTS)
    config/apiVersion.ts       # the API versions, named once (docs/API_VERSIONING.md)
    services/                  # sessionService: refresh-token sessions (rotation, reuse detection)
    middleware/                # authMiddleware (access token), CSRF guard, rate limits, request validation, 404 / errors
    validators/                # Zod schemas: what each endpoint accepts
    utils/                     # access token, refresh cookie, OTP helpers, typed replies (apiResponse)
    seed/                      # demo data (real Unsplash photos) + seed script
frontend/src/                  # View
  config/api.ts                # API_BASE_URL = <VITE_API_URL>/api/v1 (version from frontend/api-version.mjs)
  api/client.ts                # every backend call goes through here (auto token refresh + retry)
  api/session.ts               # POST /auth/refresh: one at a time, across tabs
  context/AuthContext.jsx      # signed-in user, login / register / logout
  context/ShopContext.tsx      # cart (saved in localStorage), toasts
  context/WishlistContext.tsx  # which products are saved, for the hearts and the badge
  hooks/                       # useApi (data fetching), useCountdown
  pages/                       # Home, Shop, Login, Register, Account, NotFound
  components/
    layout/                    # TopBar, Header, AccountMenu, NavBar, Footer, CartDrawer, Layout
    auth/                      # AuthLayout, FormField, PasswordStrength, route guards
    home/                      # Hero, services, categories, flash sale, promos, tabs, brands, testimonials, newsletter
    product/                   # ProductCard, ProductGrid, Rating
    common/                    # Logo, SectionTitle, SocialIcons, Toast
  data/siteContent.js          # static store copy (nav, footer links, services)
  styles/                      # base, layout, home, product, shop, responsive
```

All images are real photographs from [Unsplash](https://unsplash.com), loaded from the Unsplash CDN.

## API

Every endpoint is versioned: **`/api/v1/...`** (the base URL is `http://localhost:3000/api/v1`). The version is
named once (`backend/src/config/apiVersion.ts`, `frontend/api-version.mjs`); `GET /api/v1/version` says which versions
exist; `/api/v2/...` and other versions get `404 UNSUPPORTED_API_VERSION`. The old unversioned `/api/...` paths still
answer, with the same routers and `Deprecation` / `Link` headers, until `API_LEGACY_ROUTES=off`. Saved picture URLs
(`/api/uploads/products/...`, `/api/users/:id/photo`) have no version and never change. Strategy, migration and how
to add a version: [docs/API_VERSIONING.md](docs/API_VERSIONING.md). Every endpoint, generated from the routers:
[docs/API_ENDPOINTS.md](docs/API_ENDPOINTS.md) (`npm run api:routes` in `backend`).

| Method | Endpoint                 | Notes                                                                 |
| ------ | ------------------------ | --------------------------------------------------------------------- |
| GET    | `/api/health`            | Server + database status (unversioned, for the host; also `/api/v1/health`) |
| GET    | `/api/v1/version`        | Current and supported API versions, legacy-path status                |
| POST   | `/api/v1/auth/login`        | Body: `email`, `password`, `remember` → `data { accessToken, user }` + httpOnly refresh cookie |
| PATCH  | `/api/v1/auth/two-factor/enable`, `/disable` | 🔒 Body: `currentPassword`. Turning on also takes the emailed code (`POST …/enable/verify`) |
| POST   | `/api/v1/auth/two-factor/verify`, `/resend` | Second step of signing in: `challengeToken`, `code` → same reply as login |
| POST   | `/api/v1/auth/refresh`      | 🍪 Cookie + `X-Requested-With` → `data { accessToken }`, cookie rotated |
| POST   | `/api/v1/auth/logout`       | 🍪 Revokes this device's session, clears the cookie                   |
| POST   | `/api/v1/auth/logout-all`   | 🔒 Signs out every device                                             |
| GET    | `/api/v1/auth/sessions`     | 🔒 Devices the user is signed in on                                   |
| POST   | `/api/v1/auth/sessions/revoke-others` | 🔒 Signs out everywhere except here                          |
| DELETE | `/api/v1/auth/sessions/:id` | 🔒 Signs one device out                                               |
| *      | `/api/v1/auth/devices/*`    | 🔒 Recognised devices: list, sign out, revoke, remove                 |
| GET    | `/api/v1/auth/me`           | 🔒 `Authorization: Bearer <access token>` → current user              |
| GET    | `/api/v1/products`          | Query: `search`, filters, `sort`, `page`, `limit`: see [docs/PRODUCT_FILTERS.md](docs/PRODUCT_FILTERS.md) |
| GET    | `/api/v1/products/brands`   | Brands with product counts                                            |
| GET    | `/api/v1/products/search-suggestions` | Products for the search box while typing: see [docs/SEARCH.md](docs/SEARCH.md) |
| *      | `/api/v1/search/recent`     | 🔒 Own recent searches: list, add, merge, remove, clear                |
| GET    | `/api/v1/search/popular`    | Popular searches; `POST /api/v1/search/events` counts a guest's search   |
| GET    | `/api/v1/products/:id`      | Live products only (no drafts); never includes the cost price         |
| GET    | `/api/v1/products/:id/link-preview` | HTML with Open Graph tags, for social networks' robots        |
| POST   | `/api/v1/products`          | 🔒 Admin (multipart, photos) or approved seller (JSON, photo link)    |
| PUT    | `/api/v1/products/:id`      | 🔒 Same; sellers only their own products                              |
| DELETE | `/api/v1/products/:id`      | 🔒 Same; also deletes the product's photos from storage               |
| GET    | `/api/v1/admin/products`    | 🔒 Admin: every product, status counts, filters                       |
| GET    | `/api/v1/admin/products/:id`| 🔒 Admin: one product for the edit form (with cost price)             |
| GET    | `/api/uploads/products/:file` | Photos saved on the server (local storage / fallback)            |
| GET    | `/api/v1/stores/:slug`      | A seller's public store; also `/stats`, `/products`, `/reviews`, `/follow` 🔒 and `/view`: see [docs/STORES.md](docs/STORES.md) |
| PUT    | `/api/v1/reviews`           | 🔒 Review a delivered product of a seller; `GET /mine`, `DELETE /:productId` |
| GET    | `/api/v1/seller/analytics/overview` | 🔒 Seller: own shop's figures; also `/sales`, `/orders`, `/financial-breakdown`, `/top-products`, `/recent-orders`; admins set the commission at `/api/v1/admin/commission`: see [docs/SELLER_ANALYTICS.md](docs/SELLER_ANALYTICS.md) |
| GET    | `/api/v1/seller/analytics/categories` | 🔒 Seller: advanced analytics; also `/busy-hours`, `/locations`, `/customer-growth` and `/export?section=` (CSV): see [docs/SELLER_ADVANCED_ANALYTICS.md](docs/SELLER_ADVANCED_ANALYTICS.md) |
| GET    | `/api/v1/seller/analytics/best-sellers` | 🔒 Seller: performance analytics; also `/top-sellers`, `/product-trends`, `/cancellations`, `/returns`, `/promotions` and CSV export: see [docs/SELLER_PERFORMANCE_ANALYTICS.md](docs/SELLER_PERFORMANCE_ANALYTICS.md) |
| GET    | `/api/v1/seller/analytics/product-discovery-overview` | 🔒 Seller: product discovery; also `/failed-searches`, `/product-views`, `/wishlists` and `/product-discovery-export?section=` (CSV); admins: `/api/v1/admin/analytics/failed-searches` (+ `/export`); searches are counted at `POST /api/v1/search/results`: see [docs/PRODUCT_DISCOVERY_ANALYTICS.md](docs/PRODUCT_DISCOVERY_ANALYTICS.md) |
| GET    | `/api/v1/seller/orders`     | 🔒 Seller: own orders; also `/stats`, `/:id`, `/:id/history`, `PATCH /:id/status`, `POST /:id/cancel`: see [docs/SELLER_ORDERS.md](docs/SELLER_ORDERS.md) |
| POST   | `/api/v1/orders/:id/cancel` | 🔒 Customer: own order or items; also for sellers (`/api/v1/seller/orders/:id/cancel`) and admins (`/api/v1/admin/orders/:id/cancel`, `GET /api/v1/admin/cancellations`): see [docs/CANCELLATIONS.md](docs/CANCELLATIONS.md) |
| POST   | `/api/v1/orders/:id/returns` | 🔒 Customer: return delivered items; sellers answer at `PATCH /api/v1/seller/orders/:id/returns/:returnId`, admins at `/api/v1/admin/orders/:id/returns/:returnId` (+ `/refund`, `GET /api/v1/admin/returns`): see [docs/RETURNS.md](docs/RETURNS.md) |
| PATCH  | `/api/v1/orders/:id/payment` | 🔒 Admin: the cash of a delivered order arrived                      |
| GET    | `/api/v1/categories`, `/api/v1/categories/tree` | Active categories with live `productCount` (flat / nested) |
| GET    | `/api/v1/categories/slug/:slug` | One category, its breadcrumb and sub-categories                  |
| GET    | `/api/v1/categories/slug/:slug/products` | Its products: filters, sorting, pages                   |
| POST   | `/api/v1/categories`        | 🔒 Admin: create (also `PUT`, `DELETE` `/:id` and `PATCH` `/:id/status`) |
| GET    | `/api/v1/brands`, `/api/v1/brands/search` | Active brands: pages with product counts / names to choose from |
| GET    | `/api/v1/brands/:slug`, `/api/v1/brands/:slug/products` | One brand / its products: filters, sorting, pages |
| POST   | `/api/v1/brands`            | 🔒 Admin: create (also `PUT`, `DELETE` `/:id` and `PATCH` `/:id/status`) |
| GET    | `/api/v1/users/profile/completion` | 🔒 `completionPercentage`, `completedFields`, `incompleteFields`, `isComplete` |
| GET    | `/api/v1/wishlist`          | 🔒 Own saved products: `sortBy`, `sortOrder`, `page`, `limit`         |
| POST   | `/api/v1/wishlist/add`      | 🔒 Body: `productId`                                                  |
| DELETE | `/api/v1/wishlist/remove/:productId`, `/api/v1/wishlist/clear` | 🔒 Remove one / all                   |
| POST   | `/api/v1/stock-notifications/subscribe` | Email when a sold-out product is back: `productId`, `email` (guests) |
| GET    | `/api/v1/stock-notifications/my-subscriptions` | 🔒 Own requests; `DELETE /api/v1/stock-notifications/:id` cancels one |
| GET    | `/api/v1/notifications`     | 🔒 Own notifications; also `/unread-count`, `/stats`, `PATCH /:id/read`, `/:id/unread`, `/mark-all-read`, `DELETE /:id`, `/clear`: see [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md) |
| GET    | `/api/v1/admin/messages`    | 🔒 Admin: messages with counts and overview; `POST` (draft), `GET/PATCH/DELETE /:id`, `POST /:id/send`, `/schedule`, `/cancel`, `/retry-failed`, `GET /:id/deliveries`, `POST /preview-recipients`, `GET /recipients?q=`; recipients read `GET /api/v1/messages/:id`, `PATCH /api/v1/messages/:id/read`: see [docs/ADMIN_MESSAGES.md](docs/ADMIN_MESSAGES.md) |
| GET    | `/api/v1/coupons/my-coupons` | 🔒 Own coupons; `POST /api/v1/coupons/validate` checks a code for a cart |
| GET    | `/api/v1/admin/coupons`     | 🔒 Admin: every coupon; `GET`, `PUT` `/settings` for the welcome coupon rules |
| GET, POST | `/api/v1/admin/promo-codes`  | 🔒 Admin: promo codes; `/:id` to change or delete one, `/:id/analytics` for its use |
| GET    | `/api/v1/referrals/dashboard` | 🔒 Own referral link, limit and numbers; `POST /invite`, `GET /history`, `/rewards`; public: `/validate/:code` |
| GET    | `/api/v1/guide/progress/:guideType` | 🔒 Own progress in the `customer` or `seller` guide; `PATCH` saves, `POST …/reset` starts over |
| GET    | `/api/v1/onboarding/status` | 🔒 Customer/seller: welcome dialog, tour and setup checklist; `PATCH /tour`, `POST /tour/restart`, `PATCH /tasks`, `PATCH /welcome`, `PATCH /widget` |
| GET    | `/api/v1/admin/referrals`   | 🔒 Admin: every referral; `/stats`, `GET`, `PUT` `/settings`, `PATCH /:id` |
| GET    | `/api/v1/banners`           | Query: `placement` (`hero`, `side`, `promo`, `wide`)                  |
| POST   | `/api/v1/banners`           | Admin only                                                            |
| GET    | `/api/v1/testimonials`      |                                                                       |
| POST   | `/api/v1/testimonials`      | Admin only                                                            |
| POST   | `/api/v1/newsletter`        | Body: `{ "email": "..." }`                                            |

> 🔒 = access token, 🍪 = refresh cookie. How sign-in sessions work: [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md). Two-step sign-in: [docs/TWO_FACTOR.md](docs/TWO_FACTOR.md).
>
> Product endpoints in detail: [docs/PRODUCTS.md](docs/PRODUCTS.md). Search: [docs/SEARCH.md](docs/SEARCH.md). Stores: [docs/STORES.md](docs/STORES.md). Categories: [docs/CATEGORIES.md](docs/CATEGORIES.md). Brands: [docs/BRANDS.md](docs/BRANDS.md). Wishlist: [docs/WISHLIST.md](docs/WISHLIST.md).
> Profile: [docs/PROFILE.md](docs/PROFILE.md). Coupons: [docs/COUPONS.md](docs/COUPONS.md). Referrals: [docs/REFERRALS.md](docs/REFERRALS.md).
> Guides: [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md). Search engines, structured data and the sitemap: [docs/SEO.md](docs/SEO.md). Legal pages, policy acceptance and the contact form: [docs/LEGAL_PAGES.md](docs/LEGAL_PAGES.md). Flagged assistant chats, who may read them and the access log: [docs/FLAGGED_CHATS.md](docs/FLAGGED_CHATS.md). Toasts, error screens and back to top: [docs/UX_HELPERS.md](docs/UX_HELPERS.md).
> The banner / testimonial write endpoints are not protected yet.

## Scripts

| Folder     | Command                | What it does                               |
| ---------- | ---------------------- | ------------------------------------------ |
| `backend`  | `npm run dev`          | Start API with auto-reload (nodemon)       |
| `backend`  | `npm start`            | Start API                                  |
| `backend`  | `npm run seed`         | Replace data in Atlas with the demo data   |
| `backend`  | `npm run seed:destroy` | Delete products, categories, banners, testimonials |
| `backend`  | `npm run add-product-slugs` | Give products from before slugs one, for readable links (`-- --dry-run` only shows them) |
| `backend`  | `npm run create-brands` | Add a brand for every brand name products already have, and link them |
| `backend`  | `npm run organize-categories` | Group the flat demo categories under Electronics and Fashion |
| `backend`  | `npm run db:maintenance -- <command>` | Database clean-up, backups, verify, restore, retention ([docs/DATABASE_MAINTENANCE.md](docs/DATABASE_MAINTENANCE.md)) |
| `backend`  | `npm run chat-access -- <email> <level>` | Give an admin access to flagged assistant chats ([docs/FLAGGED_CHATS.md](docs/FLAGGED_CHATS.md)) |
| `backend`  | `npm test`             | Backend tests (in-memory MongoDB, never touches Atlas; temporary files go to `.tmp/`) |
| `frontend` | `npm run dev`          | Start React dev server                     |
| `frontend` | `npm run build`        | Production build into `frontend/dist`      |
| both       | `npm run typecheck`    | Check the types, shared contract included  |
