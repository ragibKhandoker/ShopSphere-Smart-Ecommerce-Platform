import { shareImage } from '../../utils/shareImage.ts';
import { BRAND, escapeHtml, money, siteUrl } from '../emails/layout.ts';

// The page a social network's robot gets for a product link (docs/PRODUCT_SHARING.md). People never see it: they get
// the React app at the same address. It loads nothing and runs nothing.

interface SharedProduct {
  id: string;
  title: string;
  brand?: string;
  shortDescription?: string;
  description?: string;
  price: number;
  stock?: number;
  availability?: string;
  image?: string;
}

const DESCRIPTION_LENGTH = 200;

/** One line of at most `max` characters, cut between words. */
const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  return `${chars.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
};

const page = (head: string, body: string) => `<!DOCTYPE html>
<html lang="en">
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
  const url = site && `${site}/product/${product.id}`;
  const about = product.shortDescription || product.description || `Shop ${product.title} at ${BRAND}.`;
  const description = shorten(`${money(product.price)} · ${about}`, DESCRIPTION_LENGTH);
  // A product without a photo gets the shop's own picture (frontend/public/share-default.png).
  const image = shareImage(product.image, apiOrigin) ?? (site ? { url: `${site}/share-default.png`, width: 1200, height: 630 } : null);
  const buyable = (product.stock ?? 0) > 0 && product.availability !== 'discontinued' && product.availability !== 'coming_soon';

  const tags: [attribute: 'property' | 'name', key: string, content: string | number | undefined][] = [
    ['name', 'description', description],
    ['property', 'og:site_name', BRAND],
    ['property', 'og:type', 'product'],
    ['property', 'og:title', product.title],
    ['property', 'og:description', description],
    ['property', 'og:url', url],
    ['property', 'og:image', image?.url],
    ['property', 'og:image:width', image?.width],
    ['property', 'og:image:height', image?.height],
    ['property', 'og:image:alt', image ? product.title : undefined],
    ['property', 'product:price:amount', product.price],
    ['property', 'product:price:currency', 'BDT'],
    ['property', 'product:availability', buyable ? 'in stock' : 'out of stock'],
    ['property', 'product:brand', product.brand],
    ['name', 'twitter:card', image ? 'summary_large_image' : 'summary'],
    ['name', 'twitter:title', product.title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', image?.url],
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
