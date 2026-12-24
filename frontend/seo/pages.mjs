// What each page tells search engines and social networks (docs/SEO.md): its title, description, canonical address,
// picture and structured data. The app and the page crawlers get are both made from these.
import { NOINDEX_PATHS, PRIVATE_PATHS, STATIC_PAGES, isUnder } from './config.mjs';
import { availabilityOf, breadcrumbLd, collectionLd, organizationLd, productLd, productPath, websiteLd } from './structured-data.mjs';
import { absoluteUrl, cleanPath, listAddress, money, plain, shorten } from './text.mjs';

/** @typedef {import('./config.mjs').SeoSite} SeoSite */
/**
 * @typedef {object} PageSeo
 * @property {string} title
 * @property {string} [description]
 * @property {string} [path] The canonical address, on this site. Left out: the page has none.
 * @property {boolean} index false: "noindex".
 * @property {string} [image]
 * @property {string} [imageAlt]
 * @property {'website' | 'product' | 'article'} [type]
 * @property {[property: string, content: string][]} [meta] More Open Graph properties.
 * @property {object[]} [jsonLd]
 */

const DESCRIPTION_MAX = 170;

/** "Laptops | ShopSphere". A title that names the shop already stays as it is. */
export const withSite = (site, title) => (title.toLowerCase().includes(site.name.toLowerCase()) ? title : `${title} | ${site.name}`);

const paged = (title, page) => (page > 1 ? `${title} - Page ${page}` : title);
const none = new URLSearchParams();

// ---------- Home and fixed pages ----------

/** @param {SeoSite} site @returns {PageSeo} */
export const homeSeo = (site) => ({
  title: `${site.name} | Online Shopping in Bangladesh`,
  description: `${site.name}: shop genuine electronics, fashion, beauty and home essentials with fast delivery across Bangladesh.`,
  path: '/',
  index: true,
  jsonLd: [organizationLd(site), websiteLd(site)],
});

/** @param {SeoSite} site @param {string} [what] @returns {PageSeo} */
export const notFoundSeo = (site, what = 'Page') => ({ title: `${what} not found | ${site.name}`, index: false });

/**
 * A page that needs nothing from the database. null: this address isn't one of them.
 * @param {SeoSite} site
 * @param {string} pathname
 * @param {URLSearchParams} [params]
 * @returns {PageSeo | null}
 */
export const fixedSeo = (site, pathname, params = none) => {
  const path = cleanPath(pathname);
  if (path === '/') return homeSeo(site);
  if (isUnder(path, PRIVATE_PATHS) || isUnder(path, NOINDEX_PATHS)) return { title: homeSeo(site).title, index: false };
  const page = Object.hasOwn(STATIC_PAGES, path) ? STATIC_PAGES[path] : null;
  if (!page) return null;
  const at = listAddress(path, params);
  const index = at.index && page.index !== false;
  const parent = page.parent ? [{ name: STATIC_PAGES[page.parent].crumb, path: page.parent }] : [];
  return {
    title: withSite(site, paged(page.title, at.page)),
    description: page.description,
    index,
    ...(index && { path: at.path, jsonLd: [breadcrumbLd(site, [...parent, { name: page.crumb, path }])] }),
  };
};

/**
 * Results of a search, or a filtered shop: useful to the visitor, not indexed.
 * @param {SeoSite} site
 * @param {string} heading
 * @returns {PageSeo}
 */
export const searchSeo = (site, heading) => ({ title: `${heading} | ${site.name}`, index: false });

// ---------- Products ----------

/** @typedef {Pick<import('@shopsphere/shared').Product, 'title' | 'price'> & Partial<import('@shopsphere/shared').Product>} ProductText */

/** @param {SeoSite} site @param {ProductText} product */
export const productTitle = (site, product) => {
  if (product.seoTitle) return product.seoTitle;
  const long = `${product.title} Price in Bangladesh | ${site.name}`;
  // Search results cut long titles: the product's own name comes first, and whole.
  return long.length <= 70 ? long : `${shorten(product.title, 110)} | ${site.name}`;
};

/** @param {SeoSite} site @param {ProductText} product */
export const productDescription = (site, product) => {
  if (product.seoDescription) return product.seoDescription;
  const name = shorten(product.title, 70);
  const canBuy = (product.stock ?? 0) > 0 && (product.availability ?? 'available') === 'available';
  const start = canBuy && product.price > 0 ? `Buy ${name} at ${site.name} for ${money(product.price)}.` : `${name} at ${site.name}: details, price and availability.`;
  const about = plain(product.shortDescription) || plain(product.description);
  return about ? `${start} ${shorten(about, DESCRIPTION_MAX - start.length - 1)}` : start;
};

/**
 * @param {SeoSite} site
 * @param {import('@shopsphere/shared').Product} product As the product page's API sends it.
 * @returns {PageSeo}
 */
export const productSeo = (site, product) => {
  const own = productPath(product);
  const title = productTitle(site, product);
  const description = productDescription(site, product);
  // "Link only": whoever has the link can open it, search engines don't list it.
  const index = product.visibility !== 'unlisted';
  return {
    title,
    description,
    index,
    image: product.seoImage || product.image,
    imageAlt: product.title,
    type: 'product',
    meta: [
      ['product:price:amount', String(product.price)],
      ['product:price:currency', site.currency],
      ['product:availability', availabilityOf(product).endsWith('/InStock') ? 'in stock' : 'out of stock'],
      ...(product.brand ? /** @type {[string, string][]} */ ([['product:brand', product.brand]]) : []),
    ],
    ...(index && {
      path: product.canonicalPath || own,
      jsonLd: [
        productLd(site, product, own),
        breadcrumbLd(site, [{ name: 'Shop', path: '/shop' }, ...(product.categoryPath ?? []).map((c) => ({ name: c.name, path: `/category/${c.path}` })), { name: product.title, path: own }]),
      ],
    }),
  };
};

// ---------- Lists of products ----------

/** @typedef {{ id: string; slug?: string; title: string }} Listed */
/** @typedef {import('@shopsphere/shared').CategoryDetailsResponse['category']} Category */

/**
 * @param {SeoSite} site
 * @param {{ category: Pick<Category, 'name' | 'path' | 'productCount'> & Partial<Category>; breadcrumbs: { name: string; path: string }[] }} details
 * @param {URLSearchParams} [params]
 * @param {Listed[]} [products] The products on the open page.
 * @returns {PageSeo}
 */
export const categorySeo = (site, { category, breadcrumbs }, params = none, products = []) => {
  const base = `/category/${category.path}`;
  const at = listAddress(base, params);
  // An empty category has nothing to offer someone who searches.
  const index = at.index && category.productCount > 0;
  const description = shorten(category.seoDescription || plain(category.description) || `Shop ${category.name} at ${site.name} with fast delivery across Bangladesh.`, DESCRIPTION_MAX);
  return {
    title: paged(category.seoTitle || `${category.name} Price in Bangladesh`, at.page) + (category.seoTitle && category.seoTitle.includes(site.name) ? '' : ` | ${site.name}`),
    description,
    index,
    image: category.image,
    imageAlt: category.name,
    ...(index && {
      path: at.path,
      jsonLd: [
        collectionLd(site, { name: category.name, description, path: at.path, image: category.image, products }),
        breadcrumbLd(site, breadcrumbs.map((c) => ({ name: c.name, path: `/category/${c.path}` }))),
      ],
    }),
  };
};

/**
 * @param {SeoSite} site
 * @param {Pick<import('@shopsphere/shared').Brand, 'name' | 'slug' | 'productCount'> & Partial<import('@shopsphere/shared').Brand>} brand
 * @param {URLSearchParams} [params]
 * @param {Listed[]} [products]
 * @returns {PageSeo}
 */
export const brandSeo = (site, brand, params = none, products = []) => {
  const base = `/brand/${brand.slug}`;
  const at = listAddress(base, params);
  const index = at.index && brand.productCount > 0;
  const description = shorten(plain(brand.description) || `Explore ${brand.name} products at ${site.name}: the latest ${brand.name} products, prices and offers in Bangladesh.`, DESCRIPTION_MAX);
  return {
    title: `${paged(`${brand.name} Products - Shop ${brand.name} Online`, at.page)} | ${site.name}`,
    description,
    index,
    image: brand.banner || brand.logo,
    imageAlt: brand.name,
    ...(index && {
      path: at.path,
      jsonLd: [
        collectionLd(site, {
          name: `${brand.name} products`,
          description,
          path: at.path,
          image: brand.logo,
          products,
          about: { '@type': 'Brand', name: brand.name, ...(absoluteUrl(site, brand.logo) && { logo: absoluteUrl(site, brand.logo) }) },
        }),
        breadcrumbLd(site, [{ name: 'Brands', path: '/brands' }, { name: brand.name, path: base }]),
      ],
    }),
  };
};

/**
 * A seller's public store. Its tabs are parts of the same page.
 * @param {SeoSite} site
 * @param {import('@shopsphere/shared').PublicStore} store
 * @param {URLSearchParams} [params]
 * @returns {PageSeo}
 */
export const storeSeo = (site, store, params = none) => {
  const base = `/store/${encodeURIComponent(store.slug)}`;
  const at = listAddress(base, params);
  const description = shorten(plain(store.description) || `Shop products from ${store.shopName} on ${site.name}.`, DESCRIPTION_MAX);
  return {
    title: `${paged(store.shopName, at.page)} | ${site.name}`,
    description,
    index: at.index,
    image: store.banner || store.logo,
    imageAlt: store.shopName,
    ...(at.index && {
      path: at.path,
      jsonLd: [collectionLd(site, { name: store.shopName, description, path: at.path, image: store.logo }), breadcrumbLd(site, [{ name: store.shopName, path: base }])],
    }),
  };
};

// ---------- Campaigns and help ----------

/**
 * @param {SeoSite} site
 * @param {{ name: string; slug: string; description?: string; bannerImage?: string }} campaign
 * @param {URLSearchParams} [params]
 * @returns {PageSeo}
 */
export const campaignSeo = (site, campaign, params = none) => {
  const base = `/campaigns/${campaign.slug}`;
  const at = listAddress(base, params);
  return {
    title: `${paged(campaign.name, at.page)} | ${site.name}`,
    description: shorten(plain(campaign.description) || `${campaign.name}: limited-time prices on selected products at ${site.name}, while stock lasts.`, DESCRIPTION_MAX),
    index: at.index,
    image: campaign.bannerImage,
    imageAlt: campaign.name,
    ...(at.index && { path: at.path, jsonLd: [breadcrumbLd(site, [{ name: 'Flash Sales', path: '/campaigns' }, { name: campaign.name, path: base }])] }),
  };
};

/**
 * @param {SeoSite} site
 * @param {{ title: string; slug: string; excerpt?: string; content?: string }} article
 * @returns {PageSeo}
 */
export const helpArticleSeo = (site, article) => {
  const path = `/help/${article.slug}`;
  return {
    title: `${article.title} | Help Center | ${site.name}`,
    description: shorten(article.excerpt || article.content, DESCRIPTION_MAX),
    index: true,
    type: 'article',
    path,
    jsonLd: [breadcrumbLd(site, [{ name: 'Help Center', path: '/help' }, { name: article.title, path }])],
  };
};

/**
 * A published legal page.
 * @param {SeoSite} site
 * @param {{ title: string; path: string; description?: string; content?: string; seoTitle?: string; seoDescription?: string }} page
 * @returns {PageSeo}
 */
export const legalSeo = (site, page) => ({
  title: withSite(site, page.seoTitle || page.title),
  description: shorten(page.seoDescription || page.description || plain(page.content), DESCRIPTION_MAX),
  index: true,
  path: page.path,
  jsonLd: [breadcrumbLd(site, [{ name: page.title, path: page.path }])],
});

/** One of the standard pages that isn't published yet. @param {SeoSite} site @param {string} name @returns {PageSeo} */
export const unpublishedSeo = (site, name) => ({ title: `${name} | ${site.name}`, index: false });

// ---------- The tags ----------

/**
 * One of each, whatever the page left out.
 * @param {SeoSite} site
 * @param {PageSeo} seo
 * @returns {{ title: string; canonical: string; meta: [attribute: 'name' | 'property', key: string, content: string][]; jsonLd: object[] }}
 */
export const headTags = (site, seo) => {
  const canonical = seo.index && seo.path ? absoluteUrl(site, seo.path) : '';
  const own = absoluteUrl(site, seo.image);
  const image = own || site.image;
  const description = seo.description || homeSeo(site).description || '';
  /** @type {[attribute: 'name' | 'property', key: string, content: string][]} */
  const meta = [
    ['name', 'description', description],
    ['name', 'robots', seo.index ? 'index, follow, max-image-preview:large' : 'noindex, follow'],
    ['property', 'og:site_name', site.name],
    ['property', 'og:locale', site.locale],
    ['property', 'og:type', seo.type ?? 'website'],
    ['property', 'og:title', seo.title],
    ['property', 'og:description', description],
    ['property', 'og:url', canonical],
    ['property', 'og:image', image],
    ['property', 'og:image:alt', own ? (seo.imageAlt ?? seo.title) : site.name],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:site', site.twitter],
    ['name', 'twitter:title', seo.title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', image],
    ...(seo.meta ?? []).map(([key, content]) => /** @type {['property', string, string]} */ (['property', key, content])),
  ];
  return { title: seo.title, canonical, meta: meta.filter(([, , content]) => content), jsonLd: seo.jsonLd ?? [] };
};
