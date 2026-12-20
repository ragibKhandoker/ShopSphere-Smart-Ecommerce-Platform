# Sharing products

**Share product** on the product page (`/product/<id>`) opens a dialog with Facebook, WhatsApp, X, Telegram, Email and
**Copy link**. Guests and signed-in customers get the same public link. Nothing is sent by ShopSphere: each button opens
the network's own page with the message filled in, and the customer sends it there.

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

1. A robot asks for `https://<site>/product/<id>`. `frontend/vercel.json` knows it by its `User-Agent`.
2. Vercel runs `frontend/api/product-preview.js`, which asks the API for `GET /api/products/:id/link-preview`.
3. The API answers with a small HTML page: `og:*`, `product:*` and `twitter:*` tags of that product.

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
curl -A WhatsApp http://localhost:5173/product/<id>
```

On the live site the same command must show the product's `og:title`. Then try the link in:

- Facebook: <https://developers.facebook.com/tools/debug/> (**Scrape Again** refreshes what it remembers)
- Telegram: send the link to `@WebpageBot` to refresh it
- WhatsApp and X: paste the link in a message or post

Backend tests: `backend/test/productShare.test.ts`.

## Limits

- Previews can't work for `localhost`: the networks can't reach it.
- Networks remember previews for days, so a changed price can show late.
- A sleeping API (Render's free plan) can take longer to wake than a robot waits: the first share may have no preview.
- Product links contain the product's id, as all of the shop's links do.
