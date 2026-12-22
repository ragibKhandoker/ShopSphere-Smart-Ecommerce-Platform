# Sharing products

**Share product** on the product page opens a dialog with Facebook, WhatsApp, X, Telegram, Email and
**Copy link**. Guests and signed-in customers get the same public link. Nothing is sent by ShopSphere: each button opens
the network's own page with the message filled in, and the customer sends it there.

Shared links use the product's slug: `/product/samsung-galaxy-s25-ultra`. It is made once, from the first name, and stays
when the product is renamed, so old links keep working. `/product/<id>` opens the same page, and its preview names the
slug address as the real one.

Products from before slugs existed are shared by id until they get one. Once, on each database:

```bash
cd backend
npm run add-product-slugs -- --dry-run   # show which products would get one
npm run add-product-slugs                # add them; can run again, existing slugs never change
```

## What each button opens

| Button | Address | Filled in |
| --- | --- | --- |
| Facebook | `https://www.facebook.com/sharer/sharer.php` | The link only. Facebook reads the rest from the link preview |
| WhatsApp | `https://api.whatsapp.com/send` | Name, price, short description, link. Opens the app, or WhatsApp Web |
| X | `https://twitter.com/intent/tweet` | Name, price, hashtags, link |
| Telegram | `https://t.me/share/url` | Link, name, price |
| Email | `mailto:` | Subject and body |

The messages are in `frontend/src/utils/productShare.ts`. The price is the one on the page, flash sales included.

When something doesn't work:

- **Pop-up blocked:** the link opens in a new tab instead, with a message.
- **Copying refused** or no Clipboard API: the older copy command is tried. If that is refused too, the link is selected
  and the customer is told how to copy it.
- **No photo, or a broken one:** a placeholder in the dialog, `share-default.png` in the link preview when the product
  has no photo.
- **No email app:** a page can't find out, so the message says to copy the link if nothing opens.

## Link previews

Social networks' robots don't run the React app, so they would find the same empty page for every product:

1. A robot asks for `https://<site>/product/<slug>`. `frontend/vercel.json` knows it by its `User-Agent`.
2. Vercel runs `frontend/api/product-preview.js`, which asks the API for `GET /api/v1/products/:id/link-preview`.
3. The API answers with a small HTML page: `og:*`, `product:*` and `twitter:*` tags of that product. It is the complete
   first response; no JavaScript is involved.

This also covers links that are copied from the address bar and pasted anywhere; the share button isn't needed.

| Product | Description in the preview |
| --- | --- |
| Regular price | `Name \| Price: ৳1,50,000. <short description> Shop now at ShopSphere!` |
| On sale, or in a running campaign | `Name - Now ৳1,50,000 (Previously ৳1,65,000). …` |
| Sold out, coming soon, discontinued | The same, with `Currently out of stock.`, `Coming soon.` or `No longer available.` |
| Without a description | `Discover product details and order online.` in its place |

It has at most 200 characters; only the middle part is shortened. HTML in descriptions is taken out.

Nothing is cached on our side, so a new name, price or photo is in the next preview at once (a campaign's start or end
within `CAMPAIGN_CACHE_SECONDS`, 15 by default). It costs one indexed query.

Everybody else gets the app at the same address. Drafts, archived and hidden products answer 404. If the API can't be
reached the robot gets 503, so it tries again later instead of remembering an empty preview.

Pictures are asked for as 1200 × 630 JPG from Cloudinary and Unsplash, with the whole product visible. Photos from
elsewhere are used as they are.

To add a network, add its robot's name to the `User-Agent` rule in `frontend/vercel.json`.

## Deployment

No new environment variables. These two, which the live site needs already, must be right:

| Where | Variable | Used for |
| --- | --- | --- |
| Vercel | `VITE_API_URL` | Where the preview function finds the API |
| API | `CLIENT_URL` | Its **first** address is the site's address in `og:url` and for the default picture |

Deploy the API first, then the website. The Vercel project's root directory must be `frontend`, or `frontend/api` isn't
found.

## Testing

Locally, with both servers running (the dev server uses the rule from `vercel.json`):

```bash
curl -A WhatsApp/2 http://localhost:5173/product/<slug>
```

On the live site the same command must show the product's `og:title`. Without `-A` (or with *View source* in a browser)
you get the app's page, which is the same for every product: that is expected. Then try the link in:

- Facebook: <https://developers.facebook.com/tools/debug/> (**Scrape Again** refreshes what it remembers, for Messenger too)
- LinkedIn: <https://www.linkedin.com/post-inspector/> (inspecting also refreshes)
- Telegram: send the link to `@WebpageBot` to refresh it
- WhatsApp and X: paste the link in a message or post. Neither has a refresh button; adding `?v=2` to the link makes them
  read it as a new one

Backend tests: `backend/test/productShare.test.ts`.

## Limits

- Previews can't work for `localhost`: the networks can't reach it.
- Networks remember previews for days, so a changed price can show late.
- A sleeping API (Render's free plan) can take longer to wake than a robot waits: the first share may have no preview.
- Only robots named in the `User-Agent` rule get a preview. An app that isn't in it shows a plain link.
- A photo link to another website that has since broken gives a preview without a picture. Uploaded photos don't have
  this problem.
- WhatsApp and X show only the first part of a description, which is why the price comes early.
