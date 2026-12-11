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
| `POST /api/auth/register` | name, email, password, confirmPassword, accountType (`buyer`/`seller`), phone, shopName, businessType | `202` + `verification { email, ticket, expiresIn, resendIn }` |
| `POST /api/auth/verify-otp` | email, ticket, otp | `201` + `token`, `user` |
| `POST /api/auth/resend-otp` | email, ticket | `200` + new `verification` (60 s cooldown) |

## Architecture (MVC)

```
backend/                       # Model + Controller
  server.js                    # entry: connects to Atlas, starts Express
  src/
    app.js                     # Express app, middleware, route mounting
    config/db.js               # MongoDB Atlas connection
    models/                    # M: User, Product, Category, Banner, Testimonial, Subscriber
    controllers/               # C: request handling / business logic
    routes/                    # URL -> controller mapping only
    middleware/                # authMiddleware (JWT) + 404 / error handler
    validators/                # request validation (auth)
    utils/                     # JWT helpers
    seed/                      # demo data (real Unsplash photos) + seed script
frontend/src/                  # View
  api/client.js                # every backend call goes through here
  context/AuthContext.jsx      # signed-in user, login / register / logout
  context/ShopContext.jsx      # cart, wishlist, toasts (saved in localStorage)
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

| Method | Endpoint                 | Notes                                                                 |
| ------ | ------------------------ | --------------------------------------------------------------------- |
| GET    | `/api/health`            | Server + database status                                              |
| POST   | `/api/auth/register`     | Body: `name`, `email`, `password`, `phone` (optional) → `{ token, user }` |
| POST   | `/api/auth/login`        | Body: `email`, `password` → `{ token, user }`                         |
| GET    | `/api/auth/me`           | 🔒 `Authorization: Bearer <token>` → current user                     |
| POST   | `/api/auth/logout`       | 🔒 Stateless JWT: the client deletes its token (no server revocation) |
| GET    | `/api/products`          | Query: `search`, `category`, `flashSale`, `bestSeller`, `newArrival` (`=true`), `sort` (`price_asc`, `price_desc`, `rating`, `newest`, `popular`), `page`, `limit` |
| GET    | `/api/products/brands`   | Brands with product counts                                            |
| GET    | `/api/products/:id`      |                                                                       |
| POST   | `/api/products`          | Create                                                                |
| PUT    | `/api/products/:id`      | Update                                                                |
| DELETE | `/api/products/:id`      | Delete                                                                |
| GET    | `/api/categories`        | Includes live `productCount`                                          |
| POST   | `/api/categories`        |                                                                       |
| GET    | `/api/banners`           | Query: `placement` (`hero`, `side`, `promo`, `wide`)                  |
| POST   | `/api/banners`           |                                                                       |
| GET    | `/api/testimonials`      |                                                                       |
| POST   | `/api/testimonials`      |                                                                       |
| POST   | `/api/newsletter`        | Body: `{ "email": "..." }`                                            |

> `authMiddleware` and `authorize('admin')` exist (`backend/src/middleware/authMiddleware.js`), but the
> product/category/banner write endpoints are not protected with them yet (Sprint 2, feature #7).

## Scripts

| Folder     | Command                | What it does                               |
| ---------- | ---------------------- | ------------------------------------------ |
| `backend`  | `npm run dev`          | Start API with auto-reload (nodemon)       |
| `backend`  | `npm start`            | Start API                                  |
| `backend`  | `npm run seed`         | Replace data in Atlas with the demo data   |
| `backend`  | `npm run seed:destroy` | Delete products, categories, banners, testimonials |
| `frontend` | `npm run dev`          | Start React dev server                     |
| `frontend` | `npm run build`        | Production build into `frontend/dist`      |
