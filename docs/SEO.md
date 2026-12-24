# SEO: metadata, structured data, robots.txt and the sitemap

Every public page has its own title, description, canonical link, share preview (Open Graph, Twitter) and Schema.org
data. Everything comes from the database and the page itself: what a product doesn't have is left out, never made up.

## How it works

`frontend/seo/` is the one source, used in three places:

| Who opens the page | What happens |
| --- | --- |
| A visitor | The app writes the tags into `<head>` (`components/common/RouteSeo.tsx`, `hooks/useSeo.ts`, `utils/seoHead.ts`) |
| A crawler (Google, Bing, Facebook, WhatsApp, AI search…) | `vercel.json` sends it to `api/seo-page.js`: the same app, with the tags already in the HTML and the right status (200, 301, 404) |
| `npm run dev` / `npm run preview` | `vite.config.js` does the same as Vercel |

| File | What it has |
| --- | --- |
| `seo/config.mjs` | The settings (`VITE_*`), the fixed pages' texts, the private paths |
| `seo/pages.mjs` | A builder per kind of page: `productSeo`, `categorySeo`, `brandSeo`, `storeSeo`, `campaignSeo`, `helpArticleSeo`… |
| `seo/structured-data.mjs` | The JSON-LD |
| `seo/text.mjs` | Shortening, escaping, addresses, canonical rules |
| `seo/server.mjs` | The crawler's page, robots.txt, the sitemap |

They are plain JavaScript because Vercel, Vite and Node load them as they are. Their types are in JSDoc and checked where
the app uses them.

`/product/:id` for Facebook, WhatsApp and the like still goes to the small preview page first
([PRODUCT_SHARING.md](PRODUCT_SHARING.md)). The home page is a file on Vercel, so it is served before any rule: crawlers that
don't run JavaScript see the defaults in `index.html` there; Google runs the app and sees all of it.

If the API doesn't answer, crawlers get the plain app (200, not kept) instead of an error, and the sitemap answers 503.

## Which pages are indexed

| Page | Indexed | Canonical |
| --- | --- | --- |
| Home, shop, brands, campaigns, collections, guides, help, policies | yes | itself |
| Product | yes, unless "Link only" | its slug, or the "Original page" an admin set |
| Category, brand | yes, unless empty | itself; page 2 and on: `?page=2` |
| Store, campaign, help article | yes | itself |
| [Legal page](LEGAL_PAGES.md) | yes, once published (`/contact` and `/privacy-policy` always) | itself |
| Search (`?q=`), any filter | no | none |
| Recommended for you, sign-in pages, account, orders, checkout, seller and admin area | no | none |
| Something that doesn't exist | no, 404 | none |

Sorting, tabs and tracking parameters (`utm_*`, `fbclid`) never make another page.

## Structured data

| Page | Types |
| --- | --- |
| Home | Organization, WebSite with SearchAction |
| Product | Product, Offer, Brand, AggregateRating, BreadcrumbList |
| Category, brand, store | CollectionPage (with an ItemList of the products shown; not for stores), BreadcrumbList |
| Other public pages | BreadcrumbList |

- **Price** is what the customer pays now, a running campaign included. `priceValidUntil` only for a campaign, as only that ends by itself.
- **AggregateRating** counts the reviews in the database (`reviewSummary` of `GET /products/:id`). The demo products' ratings have no reviews behind them, so they have none.
- GTIN, MPN, condition, shipping and return policy: the shop doesn't keep these, so they aren't there.

## Admin: a product's own texts

**Admin > Products > Edit > Search engines**, with a live preview. All optional.

| Field | Rule |
| --- | --- |
| `seoTitle` | up to 70 characters |
| `seoDescription` | up to 170 |
| `seoImage` | an https link |
| `canonicalPath` | `/product/…` or `/category/…` of a page that is open to customers |
| `seoKeywords` | up to 10; admins only, never on the site |

Sellers can't set them: the API refuses the request. Categories have their own title and description
([CATEGORIES.md](CATEGORIES.md)). No migration is needed: old products have no such fields and use the automatic texts.

## Settings

In `frontend/.env`, and on Vercel under Settings > Environment Variables. All optional.

| Variable | Meaning |
| --- | --- |
| `VITE_SITE_URL` | The live address, e.g. `https://www.example.com`. **Set this on Vercel.** Without it: Vercel's production domain, or the address in use |
| `VITE_SITE_NAME` | Default `ShopSphere` |
| `VITE_DEFAULT_OG_IMAGE` | https picture for pages without one. Default `/share-default.png` |
| `VITE_TWITTER_SITE` | `@handle` |
| `VITE_ORG_SAME_AS` | Official social profiles, with commas |
| `VITE_ORG_EMAIL`, `VITE_ORG_PHONE` | Public customer service contact |

## robots.txt and the sitemap

- `/robots.txt` keeps crawlers out of private pages and names the sitemap. A Vercel preview deployment is closed to them altogether. It isn't security: the sign-in is.
- `/sitemap.xml` lists the files: `/sitemaps/pages.xml`, `/sitemaps/products-1.xml`… (5,000 addresses each).
- The entries come from `GET /api/v1/seo/sitemap` and `/seo/sitemap/:section?page=`: listed products, visible categories and active brands with products, open stores, published help articles and legal pages. `lastmod` is the date in the database; stores have none.

## Checking it

Locally, with the API and `npm run dev` running:

```bash
curl -A Googlebot http://localhost:5173/product/<slug>
curl -I -A Googlebot http://localhost:5173/product/does-not-exist   # 404
curl http://localhost:5173/robots.txt
curl http://localhost:5173/sitemap.xml
```

On the live site:

1. [Google Rich Results Test](https://search.google.com/test/rich-results): a product's address. Expect "Product snippets", "Merchant listings" and "Breadcrumbs". Missing optional fields (GTIN, shipping, returns) are warnings.
2. [Schema.org Validator](https://validator.schema.org): any address.
3. [Search Console](https://search.google.com/search-console): add the site, then Sitemaps > `sitemap.xml`. URL Inspection > Test live URL shows the canonical and the HTML Google sees.
4. [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/): the share preview.

Google decides what it shows: correct data makes rich results possible, not certain.

Tests: `backend/test/seo.test.ts`.

## Adding a page

- A fixed page: one line in `STATIC_PAGES` (`seo/config.mjs`). It then has its tags and a place in the sitemap.
- A page from the database: a builder in `seo/pages.mjs`, `useSeo(builder(...))` in the page, a case in `pageSeo` (`seo/server.mjs`) and a section in `backend/src/services/seo/sitemap.service.ts`.
- A private page: its path in `PRIVATE_PATHS`.
