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

## Architecture (MVC)

```
backend/                       # Model + Controller
  server.js                    # entry: connects to Atlas, starts Express
  src/
    app.js                     # Express app, middleware, route mounting
    config/db.js               # MongoDB Atlas connection
    models/                    # M: Product, Category, Banner, Testimonial, Subscriber
    controllers/               # C: request handling / business logic
    routes/                    # URL -> controller mapping only
    middleware/                # 404 + error handler
    seed/                      # demo data (real Unsplash photos) + seed script
frontend/src/                  # View
  api/client.js                # every backend call goes through here
  context/ShopContext.jsx      # cart, wishlist, toasts (saved in localStorage)
  hooks/                       # useApi (data fetching), useCountdown
  pages/                       # HomePage, ShopPage, NotFoundPage
  components/
    layout/                    # TopBar, Header, NavBar, Footer, CartDrawer, Layout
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

> The write endpoints (POST/PUT/DELETE) have no authentication yet — add auth before deploying.

## Scripts

| Folder     | Command                | What it does                               |
| ---------- | ---------------------- | ------------------------------------------ |
| `backend`  | `npm run dev`          | Start API with auto-reload (nodemon)       |
| `backend`  | `npm start`            | Start API                                  |
| `backend`  | `npm run seed`         | Replace data in Atlas with the demo data   |
| `backend`  | `npm run seed:destroy` | Delete products, categories, banners, testimonials |
| `frontend` | `npm run dev`          | Start React dev server                     |
| `frontend` | `npm run build`        | Production build into `frontend/dist`      |
