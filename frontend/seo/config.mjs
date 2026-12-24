// SEO settings and the list of the shop's pages (docs/SEO.md). One source for the app (src/hooks/useSeo.ts), the page
// search engines get (api/seo-page.js), robots.txt, the sitemap and the dev server (vite.config.js). Plain JavaScript
// like link-preview.mjs: Node, Vercel and Vite all load it as it is. Its types are the JSDoc ones.

/**
 * @typedef {object} SeoSite
 * @property {string} url The site's own address, without a trailing slash: "https://shop.example.com".
 * @property {string} name
 * @property {string} image Shown with a shared link when the page has no picture of its own. Absolute.
 * @property {string} apiOrigin Where "/api/..." pictures are served from; '' = this site.
 * @property {string} locale Open Graph's language_TERRITORY.
 * @property {string} currency
 * @property {string} twitter "@handle", or ''.
 * @property {string[]} sameAs The shop's official social profiles.
 * @property {string} email Public customer service address, or ''.
 * @property {string} phone Public customer service number, or ''.
 */

export const DEFAULT_SITE_NAME = 'ShopSphere';
/** The shop's one currency. */
export const CURRENCY = 'BDT';

const http = (value) => {
  const text = (value ?? '').trim();
  return /^https?:\/\//i.test(text) && URL.canParse(text) ? text : '';
};

/**
 * From VITE_* variables. `origin`: the address in use, when VITE_SITE_URL isn't set.
 * @param {Record<string, unknown>} env
 * @param {string} origin
 * @param {string} [apiOrigin]
 * @returns {SeoSite}
 */
export const seoSite = (env, origin, apiOrigin = '') => {
  const read = (name) => String(env[name] ?? '').trim();
  const url = new URL(http(read('VITE_SITE_URL')) || origin).origin;
  return {
    url,
    name: read('VITE_SITE_NAME') || DEFAULT_SITE_NAME,
    image: http(read('VITE_DEFAULT_OG_IMAGE')) || `${url}/share-default.png`,
    apiOrigin,
    locale: 'en_US',
    currency: CURRENCY,
    twitter: /^@\w{1,15}$/.test(read('VITE_TWITTER_SITE')) ? read('VITE_TWITTER_SITE') : '',
    // Only what is really the shop's: nothing is made up when these are empty.
    sameAs: read('VITE_ORG_SAME_AS').split(',').map(http).filter(Boolean),
    email: read('VITE_ORG_EMAIL'),
    phone: read('VITE_ORG_PHONE'),
  };
};

/**
 * Public pages whose metadata doesn't come from the database. `index: false`: open to everyone, but not for search.
 * @type {Record<string, { title: string; description: string; crumb: string; index?: false; parent?: string }>}
 */
export const STATIC_PAGES = {
  '/shop': { crumb: 'Shop', title: 'Shop All Products Online in Bangladesh', description: 'Browse every product in the store: electronics, fashion, beauty, home essentials and more, with fast delivery across Bangladesh.' },
  '/brands': { crumb: 'Brands', title: 'All Brands - Shop by Brand', description: 'Browse every brand in the store and shop their latest products, offers and deals with fast delivery across Bangladesh.' },
  '/campaigns': { crumb: 'Flash Sales', title: 'Flash Sales & Campaigns', description: 'Sales running now and coming up next: limited-time prices on selected products, while stock lasts.' },
  '/collections/flash-deals': { crumb: 'Flash Deals', title: 'Flash Deals - Limited-Time Discounts', description: 'Big discounts for a short time, while stock lasts. See the flash deals running now.' },
  '/collections/new-arrivals': { crumb: 'New Arrivals', title: 'New Arrivals - Latest Products', description: 'The latest products added to the store, newest first, with delivery across Bangladesh.' },
  '/collections/trending': { crumb: 'Trending Now', title: 'Trending Products This Week', description: 'What shoppers in Bangladesh are viewing, saving and buying the most this week.' },
  '/collections/best-sellers': { crumb: 'Best Sellers', title: 'Best Sellers - Our Most-Bought Products', description: 'Our most-bought products, ranked by orders that were delivered.' },
  '/collections/under-500': { crumb: 'Under ৳500', title: 'Products Under ৳500', description: 'Affordable products under ৳500, in stock and ready to be delivered across Bangladesh.' },
  // Made for each visitor: nothing for a search engine to list.
  '/collections/for-you': { crumb: 'Recommended for You', title: 'Recommended for You', description: 'Products picked from what you browse and buy.', index: false },
  '/how-it-works': { crumb: 'How It Works', title: 'How It Works', description: 'How shopping and selling work here, step by step: finding products, ordering, paying, delivery, and opening your own shop.' },
  '/how-it-works/customer': { crumb: 'Customer Guide', parent: '/how-it-works', title: 'Customer Guide: How Shopping Works', description: 'A step-by-step guide for shoppers: find products, order, pay and follow your delivery.' },
  '/how-it-works/seller': { crumb: 'Seller Guide', parent: '/how-it-works', title: 'Seller Guide: How to Sell Online', description: 'A step-by-step guide for sellers: open a shop, list products, manage orders and stock, and grow your business.' },
  '/help': { crumb: 'Help Center', title: 'Help Center', description: 'Answers about ordering, delivery, payment, returns, cancellations and your account.' },
  // These two always show something; an admin's published text takes over their tags (LEGAL_PATHS below).
  '/contact': { crumb: 'Contact Us', title: 'Contact Us', description: 'Contact us about an order, a payment, a return, selling, or a technical problem.' },
  '/privacy-policy': { crumb: 'Privacy Policy', title: 'Privacy Policy', description: 'What we keep about you, why, and the choices you have.' },
  '/cookie-policy': { crumb: 'Cookie Policy', title: 'Cookie Policy', description: 'What the site stores in your browser, why, for how long, and how you control it.' },
};

/** The standard legal pages by address (docs/LEGAL_PAGES.md): admins write and publish them. Others are at /legal/<slug>. */
export const LEGAL_PATHS = {
  '/about': { slug: 'about', name: 'About Us' },
  '/contact': { slug: 'contact', name: 'Contact Us' },
  '/privacy-policy': { slug: 'privacy-policy', name: 'Privacy Policy' },
  '/return-refund-policy': { slug: 'return-refund-policy', name: 'Return & Refund Policy' },
  '/terms-and-conditions': { slug: 'terms-and-conditions', name: 'Terms & Conditions' },
  '/seller-policy': { slug: 'seller-policy', name: 'Seller Policy' },
};

/** Behind a sign-in, or personal: never in search results, and robots.txt asks crawlers to stay out. (Security is the sign-in's job.) */
export const PRIVATE_PATHS = ['/admin', '/seller', '/account', '/settings', '/checkout', '/wishlist', '/my-orders', '/my-cancellations', '/messages'];

/** Open to everyone but of no use in search results. Crawlers may read them, or they would never see the noindex. */
export const NOINDEX_PATHS = ['/login', '/register', '/verify-email', '/verify-identity', '/restore-account', '/forgot-password', '/account-closed'];

/** Is `path` one of these pages, or under one? "/seller" covers "/seller/orders", not "/sellers". */
export const isUnder = (path, list) => list.some((p) => path === p || path.startsWith(`${p}/`));
