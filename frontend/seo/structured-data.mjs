// Schema.org data (JSON-LD) of the shop's pages (docs/SEO.md). Only what is in the database and on the page: a value
// the product doesn't have is left out, never made up.
import { absoluteUrl, plain, shorten } from './text.mjs';

/** @typedef {import('./config.mjs').SeoSite} SeoSite */
/** @typedef {{ name: string; path?: string }} Crumb */

const CONTEXT = 'https://schema.org';
/** Enough for a full page of any list, small enough to stay a detail of the page. */
const MAX_LIST = 24;

/** Without what is missing. */
const only = (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));

/** @param {SeoSite} site */
export const organizationLd = (site) =>
  only({
    '@context': CONTEXT,
    '@type': 'Organization',
    '@id': `${site.url}/#organization`,
    name: site.name,
    url: `${site.url}/`,
    logo: `${site.url}/icons/icon-512.png`,
    sameAs: site.sameAs,
    contactPoint:
      site.email || site.phone ? only({ '@type': 'ContactPoint', contactType: 'customer service', email: site.email, telephone: site.phone, areaServed: 'BD' }) : undefined,
  });

/** @param {SeoSite} site */
export const websiteLd = (site) => ({
  '@context': CONTEXT,
  '@type': 'WebSite',
  '@id': `${site.url}/#website`,
  name: site.name,
  url: `${site.url}/`,
  publisher: { '@id': `${site.url}/#organization` },
  // The shop's own search page: /shop?q=
  potentialAction: {
    '@type': 'SearchAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${site.url}/shop?q={search_term_string}` },
    'query-input': 'required name=search_term_string',
  },
});

/**
 * The page's own trail, "Home" first. The open page is last.
 * @param {SeoSite} site
 * @param {Crumb[]} crumbs
 */
export const breadcrumbLd = (site, crumbs) => ({
  '@context': CONTEXT,
  '@type': 'BreadcrumbList',
  itemListElement: [{ name: 'Home', path: '/' }, ...crumbs].map(({ name, path }, i) => only({ '@type': 'ListItem', position: i + 1, name, item: path && absoluteUrl(site, path) })),
});

/** Can it be bought now? Coming soon isn't a pre-order: it can't be ordered yet. */
export const availabilityOf = ({ stock, availability }) =>
  `${CONTEXT}/${availability === 'discontinued' ? 'Discontinued' : availability === 'coming_soon' || !(stock > 0) ? 'OutOfStock' : 'InStock'}`;

/**
 * The main photo first.
 * @param {SeoSite} site
 */
export const productImages = (site, { image, images }) =>
  [...new Set([image, ...(images ?? []).map((i) => i.secure_url)].map((src) => absoluteUrl(site, src)).filter(Boolean))].slice(0, 8);

/**
 * @param {SeoSite} site
 * @param {import('@shopsphere/shared').Product} product
 * @param {string} path The product's own page.
 */
export const productLd = (site, product, path) => {
  const url = absoluteUrl(site, path);
  const { reviewSummary, campaign } = product;
  const shop = product.seller && typeof product.seller === 'object' ? product.seller : null;
  return only({
    '@context': CONTEXT,
    '@type': 'Product',
    '@id': `${url}#product`,
    name: product.title,
    description: shorten(plain(product.description) || plain(product.shortDescription), 5000),
    image: productImages(site, product),
    sku: product.sku,
    brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
    category: (product.categoryPath ?? []).map((c) => c.name).join(' > '),
    url,
    offers:
      product.price > 0
        ? only({
            '@type': 'Offer',
            url,
            priceCurrency: site.currency,
            // What the customer pays now, a running campaign included. Never the crossed-out price.
            price: String(product.price),
            // Only a campaign ends by itself and takes its price with it.
            priceValidUntil: campaign && !campaign.soldOut ? String(campaign.endsAt).slice(0, 10) : undefined,
            availability: availabilityOf(product),
            seller: shop
              ? { '@type': 'Organization', name: shop.shopName, url: absoluteUrl(site, `/store/${encodeURIComponent(shop.slug)}`) }
              : { '@type': 'Organization', name: site.name, url: `${site.url}/` },
          })
        : undefined,
    // From real reviews only (the API counts them); a product without any says nothing.
    aggregateRating:
      reviewSummary && reviewSummary.count > 0
        ? { '@type': 'AggregateRating', ratingValue: reviewSummary.rating, reviewCount: reviewSummary.count, bestRating: 5, worstRating: 1 }
        : undefined,
  });
};

/**
 * A page of products (a category, a brand, a store) with the ones shown on it.
 * @param {SeoSite} site
 * @param {{ name: string; description?: string; path: string; image?: string; products?: { id: string; slug?: string; title: string }[]; about?: object }} page
 */
export const collectionLd = (site, { name, description, path, image, products = [], about }) => {
  const url = absoluteUrl(site, path);
  const shown = products.slice(0, MAX_LIST);
  return only({
    '@context': CONTEXT,
    '@type': 'CollectionPage',
    '@id': `${url}#page`,
    name,
    description,
    url,
    image: absoluteUrl(site, image),
    isPartOf: { '@id': `${site.url}/#website` },
    about,
    mainEntity: shown.length
      ? {
          '@type': 'ItemList',
          numberOfItems: shown.length,
          itemListElement: shown.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: absoluteUrl(site, productPath(p)), name: p.title })),
        }
      : undefined,
  });
};

/** A product's one address: by its slug, or by its id when it is too old to have one. */
export const productPath = ({ id, slug }) => `/product/${encodeURIComponent(slug || id)}`;
