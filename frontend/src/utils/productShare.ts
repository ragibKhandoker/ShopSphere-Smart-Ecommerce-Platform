import type { Product } from '../types/catalog.ts';
import { formatPrice } from './format.js';

// Links that share a product (docs/PRODUCT_SHARING.md). Each opens the network's own page with the message filled in;
// nothing is sent until the customer sends it there.

export type ShareableProduct = Pick<Product, 'id' | 'slug' | 'title' | 'price' | 'image'> & { shortDescription?: string; description?: string };

export type SharePlatform = 'facebook' | 'whatsapp' | 'x' | 'telegram' | 'email';

export interface ProductShare {
  /** The product's public page. */
  url: string;
  links: Record<SharePlatform, string>;
}

/** One line of at most `max` characters, cut between words. */
export const shorten = (text: string | undefined, max: number) => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  // By character, not by half of an emoji: encodeURIComponent refuses those.
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  return `${chars.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
};

/** Its address by name. Older products without a slug go by their id; the page opens with either. */
export const productPath = ({ id, slug }: Pick<Product, 'id' | 'slug'>) => `/product/${encodeURIComponent(slug || id)}`;

// encodeURIComponent, not URLSearchParams: email apps show a "+" as a plus sign, not as a space.
const withQuery = (address: string, query: Record<string, string>) =>
  `${address}?${Object.entries(query)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')}`;

/** null when the product has no name or no page of its own to link to. */
export const productShare = (product: ShareableProduct, origin = window.location.origin): ProductShare | null => {
  // A short name keeps X within its 280 characters, whatever the alphabet.
  const title = shorten(product.title, 100);
  if (!product.id || !title || !/^https?:/.test(origin)) return null;

  const url = new URL(productPath(product), origin).href;
  const price = Number.isFinite(product.price) ? formatPrice(product.price) : '';
  const about = shorten(product.shortDescription || product.description, 140);
  // Lines of a message; what the product doesn't have is left out.
  const priceLine = price ? [`Price: ${price}`] : [];
  const aboutLine = about ? [`About: ${about}`] : [];

  const whatsapp = ['Check out this amazing product!', '', `Product: ${title}`, ...priceLine, ...aboutLine, '', `View Product: ${url}`];
  const email = [
    'Hello,',
    '',
    'I found an interesting product that you might like.',
    '',
    `Product Name: ${title}`,
    ...priceLine,
    '',
    `Product Link: ${url}`,
    '',
    'Check it out!',
  ];

  return {
    url,
    links: {
      // Facebook takes only the address, and reads the rest from the page's Open Graph tags.
      facebook: withQuery('https://www.facebook.com/sharer/sharer.php', { u: url }),
      whatsapp: withQuery('https://api.whatsapp.com/send', { text: whatsapp.join('\n') }),
      x: withQuery('https://twitter.com/intent/tweet', {
        text: `Check out ${title}${price && ` for ${price}`}! #Shopping #Ecommerce`,
        url,
      }),
      telegram: withQuery('https://t.me/share/url', { url, text: [title, ...priceLine].join('\n') }),
      // Line breaks in a mailto address are CRLF (RFC 6068).
      email: withQuery('mailto:', { subject: 'Check out this product!', body: email.join('\r\n') }),
    },
  };
};
