import { shareImage } from '../../utils/shareImage.ts';
import { BRAND, escapeHtml, money, siteUrl } from '../emails/layout.ts';

// The page a social network's robot gets for a product link (docs/PRODUCT_SHARING.md). People never see it: they get
// the React app at the same address. It loads nothing and runs nothing.

interface SharedProduct {
  id: string;
  slug?: string;
  title: string;
  brand?: string;
  shortDescription?: string;
  description?: string;
  /** What the customer pays now: a flash sale or campaign is in it already. */
  price: number;
  /** The regular price, when higher. */
  oldPrice?: number | null;
  stock?: number;
  availability?: string;
  image?: string;
}

const DESCRIPTION_LENGTH = 200;
/** The shop's one currency, shown as ৳ by money(). */
const CURRENCY = 'BDT';

/** One line of at most `max` characters, cut between words. */
const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  return `${chars.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
};

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Text someone pasted with its formatting, as plain text. "<" in "under <5 kg" is not a tag. */
const plain = (text = '') =>
  text
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity])
    .trim();

/** Why it can't be bought now. '' when it can. */
const stockNote = ({ availability, stock = 0 }: SharedProduct) => {
  if (availability === 'coming_soon') return 'Coming soon.';
  if (availability === 'discontinued') return 'No longer available.';
  return stock > 0 ? '' : 'Currently out of stock.';
};

/** Name, price, stock, what it is, shop. The middle gives way, so the price and the shop's name always fit. */
const describe = (product: SharedProduct) => {
  const name = shorten(product.title, 70);
  const { price, oldPrice } = product;
  const start = [
    oldPrice && oldPrice > price ? `${name} - Now ${money(price)} (Previously ${money(oldPrice)}).` : `${name} | Price: ${money(price)}.`,
    stockNote(product),
  ]
    .filter(Boolean)
    .join(' ');
  const end = stockNote(product) ? `Discover more at ${BRAND}!` : `Shop now at ${BRAND}!`;
  const about = plain(product.shortDescription) || plain(product.description) || 'Discover product details and order online.';
  return `${start} ${shorten(about, DESCRIPTION_LENGTH - start.length - end.length - 2)} ${end}`;
};

const page = (head: string, body: string) => `<!DOCTYPE html>
<html lang="en" prefix="og: https://ogp.me/ns# product: https://ogp.me/ns/product#">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}
</head>
<body>
${body}
</body>
</html>`;

export const productLinkPreviewPage = (product: SharedProduct, apiOrigin: string) => {
  const site = siteUrl();
  const url = site && `${site}/product/${product.slug || product.id}`;
  const description = describe(product);
  const onSale = Boolean(product.oldPrice && product.oldPrice > product.price);
  // A product without a photo gets the shop's own picture (frontend/public/share-default.png).
  const image = shareImage(product.image, apiOrigin) ?? (site ? { url: `${site}/share-default.png`, width: 1200, height: 630 } : null);

  const tags: [attribute: 'property' | 'name', key: string, content: string | number | undefined][] = [
    ['name', 'description', description],
    ['property', 'og:site_name', BRAND],
    ['property', 'og:type', 'product'],
    ['property', 'og:title', product.title],
    ['property', 'og:description', description],
    ['property', 'og:url', url],
    ['property', 'og:image', image?.url],
    ['property', 'og:image:secure_url', image?.url.startsWith('https:') ? image.url : undefined],
    ['property', 'og:image:width', image?.width],
    ['property', 'og:image:height', image?.height],
    ['property', 'og:image:alt', image ? product.title : undefined],
    ['property', 'og:price:amount', product.price],
    ['property', 'og:price:currency', CURRENCY],
    ['property', 'product:price:amount', product.price],
    ['property', 'product:price:currency', CURRENCY],
    ['property', 'product:original_price:amount', onSale ? product.oldPrice! : undefined],
    ['property', 'product:original_price:currency', onSale ? CURRENCY : undefined],
    ['property', 'product:availability', stockNote(product) ? 'out of stock' : 'in stock'],
    ['property', 'product:brand', product.brand],
    ['name', 'twitter:card', image ? 'summary_large_image' : 'summary'],
    ['name', 'twitter:title', product.title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', image?.url],
    ['name', 'twitter:image:alt', image ? product.title : undefined],
  ];

  return page(
    [
      `<title>${escapeHtml(`${product.title} | ${BRAND}`)}</title>`,
      ...(url ? [`<link rel="canonical" href="${escapeHtml(url)}">`] : []),
      ...tags
        .filter(([, , content]) => content !== undefined && content !== '')
        .map(([attribute, key, content]) => `<meta ${attribute}="${key}" content="${escapeHtml(String(content))}">`),
    ].join('\n'),
    [
      `<h1>${escapeHtml(product.title)}</h1>`,
      `<p>${escapeHtml(description)}</p>`,
      ...(url ? [`<p><a href="${escapeHtml(url)}">View this product at ${BRAND}</a></p>`] : []),
    ].join('\n'),
  );
};

export const missingProductPage = () =>
  page(`<title>Product not found | ${BRAND}</title>\n<meta name="robots" content="noindex">`, '<h1>Product not found</h1>');
