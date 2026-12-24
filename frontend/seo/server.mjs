// What crawlers get from the website's address (docs/SEO.md): the app's own page with its title, description, canonical
// link, share preview and structured data already in it, and the right status; robots.txt; the sitemap. Used by the
// Vercel Functions in api/ and by vite.config.js (dev and preview). Visitors get the same page and the app fills these in.
import { API_PREFIX } from '../api-version.mjs';
import { LEGAL_PATHS, NOINDEX_PATHS, PRIVATE_PATHS, STATIC_PAGES } from './config.mjs';
import { brandSeo, campaignSeo, categorySeo, fixedSeo, headTags, helpArticleSeo, legalSeo, notFoundSeo, productSeo, storeSeo, unpublishedSeo } from './pages.mjs';
import { productPath } from './structured-data.mjs';
import { absoluteUrl, cleanPath, escapeHtml, jsonForScript } from './text.mjs';

/** @typedef {import('./config.mjs').SeoSite} SeoSite */
/** @typedef {import('./pages.mjs').PageSeo} PageSeo */
/** @typedef {{ status: number; data: any }} ApiReply */
/** @typedef {(path: string) => Promise<ApiReply>} Ask Asks the API for /api/v1<path>. */

const TIMEOUT = 8000;

/**
 * @param {string} apiUrl The API's origin.
 * @returns {Ask}
 */
export const apiReader = (apiUrl) => async (path) => {
  const res = await fetch(`${apiUrl}${API_PREFIX}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
  return { status: res.status, data: res.ok ? await res.json() : null };
};

// ---------- Which page ----------

const SLUG = /^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*$/u;

/** The API's answer, or null when there is no such thing. Any other trouble is an error, not "not found". */
const read = async (ask, path) => {
  const { status, data } = await ask(path);
  if (status === 404 || status === 400) return null;
  if (!data) throw new Error(`the API answered ${status} to ${path}`);
  return data;
};

/** `page` of a list, for the products shown on it. A list that can't be read only leaves them out. */
const listed = async (ask, path, params, limit) => {
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const res = await ask(`${path}?page=${page}&limit=${limit}`).catch(() => null);
  return res?.data?.products ?? [];
};

/**
 * @param {SeoSite} site
 * @param {Ask} ask
 * @param {string} pathname
 * @param {URLSearchParams} params
 * @returns {Promise<{ status: number; seo?: PageSeo; location?: string }>}
 */
export const pageSeo = async (site, ask, pathname, params) => {
  const path = cleanPath(pathname);
  const legal = Object.hasOwn(LEGAL_PATHS, path) ? LEGAL_PATHS[path] : null;
  if (legal) {
    const found = await read(ask, `/legal-pages/${legal.slug}`);
    if (found) return { status: 200, seo: legalSeo(site, found.page) };
    // Two of them have something to show anyway: the fixed tags below.
    if (!Object.hasOwn(STATIC_PAGES, path)) return { status: 404, seo: unpublishedSeo(site, legal.name) };
  }
  const fixed = fixedSeo(site, path, params);
  if (fixed) return { status: 200, seo: fixed };

  const missing = (what) => ({ status: 404, seo: notFoundSeo(site, what) });
  const [kind, ...rest] = path.slice(1).split('/');
  let names;
  try {
    names = rest.map(decodeURIComponent);
  } catch {
    return missing('Page');
  }
  const name = names.at(-1);
  if (!name || !names.every((n) => n.length <= 120 && SLUG.test(n)) || (kind !== 'category' && names.length > 1)) return missing('Page');
  const ref = encodeURIComponent(name);
  /** An address the page had before, or another one it opens with: one address each, for good. */
  const moved = (to) => (absoluteUrl(site, to) === absoluteUrl(site, path) ? null : { status: 301, location: to });

  switch (kind) {
    case 'product': {
      const product = await read(ask, `/products/${ref}`);
      return product ? (moved(productPath(product)) ?? { status: 200, seo: productSeo(site, product) }) : missing('Product');
    }
    case 'category': {
      const details = await read(ask, `/categories/slug/${encodeURIComponent(name.toLowerCase())}`);
      if (!details) return missing('Category');
      const to = moved(`/category/${details.category.path}`);
      if (to) return to;
      return { status: 200, seo: categorySeo(site, details, params, await listed(ask, `/categories/slug/${details.category.slug}/products`, params, 24)) };
    }
    case 'brand': {
      const found = await read(ask, `/brands/${encodeURIComponent(name.toLowerCase())}`);
      if (!found) return missing('Brand');
      const to = moved(`/brand/${found.brand.slug}`);
      if (to) return to;
      return { status: 200, seo: brandSeo(site, found.brand, params, await listed(ask, `/brands/${found.brand.slug}/products`, params, 12)) };
    }
    case 'store': {
      const found = await read(ask, `/stores/${ref}`);
      if (!found) return missing('Store');
      return moved(`/store/${encodeURIComponent(found.store.slug)}`) ?? { status: 200, seo: storeSeo(site, found.store, params) };
    }
    case 'campaigns': {
      const found = await read(ask, `/campaigns/${ref}`);
      return found ? { status: 200, seo: campaignSeo(site, found.campaign, params) } : missing('Sale');
    }
    case 'help': {
      const found = await read(ask, `/help/articles/${ref}`);
      return found ? { status: 200, seo: helpArticleSeo(site, found.article) } : missing('Article');
    }
    case 'legal': {
      const found = await read(ask, `/legal-pages/${encodeURIComponent(name.toLowerCase())}`);
      if (!found) return missing('Page');
      return moved(found.page.path) ?? { status: 200, seo: legalSeo(site, found.page) };
    }
    default:
      return missing('Page');
  }
};

// ---------- The page ----------

/**
 * The tags as HTML. `data-seo` marks them for the app, which takes them over (src/hooks/useSeo.ts).
 * @param {SeoSite} site
 * @param {PageSeo} seo
 */
export const renderHead = (site, seo) => {
  const { title, canonical, meta, jsonLd } = headTags(site, seo);
  return [
    `<title>${escapeHtml(title)}</title>`,
    ...meta.map(([attribute, key, content]) => `<meta ${attribute}="${escapeHtml(key)}" content="${escapeHtml(content)}" data-seo />`),
    ...(canonical ? [`<link rel="canonical" href="${escapeHtml(canonical)}" data-seo />`] : []),
    ...jsonLd.map((data) => `<script type="application/ld+json" data-seo>${jsonForScript(data)}</script>`),
  ].join('\n    ');
};

/** The app's index.html with these tags in place of its own title, description and share preview. */
export const injectHead = (html, head) =>
  html
    .replace(/[ \t]*<title>[\s\S]*?<\/title>\n?/i, '')
    .replace(/[ \t]*<meta\s+(?:name="(?:description|robots|twitter:[^"]*)"|property="(?:og|product):[^"]*")[^>]*>\n?/gi, '')
    // A function: "$&" in a product's name is text, not a pattern.
    .replace('</head>', () => `  ${head}\n  </head>`);

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8' };
const HTML = { 'Content-Type': 'text/html; charset=utf-8' };
const XML = { 'Content-Type': 'application/xml; charset=utf-8' };
/** Kept at the edge for a while: a crawler's hundred requests don't become a hundred to the API. */
const SHARED = (seconds) => ({ 'Cache-Control': `public, max-age=0, s-maxage=${seconds}` });

/**
 * @param {{ site: SeoSite; ask: Ask; html: string; pathname: string; params: URLSearchParams }} request
 */
export const crawlerPage = async ({ site, ask, html, pathname, params }) => {
  try {
    const { status, seo, location } = await pageSeo(site, ask, pathname, params);
    if (location) return new Response(null, { status, headers: { Location: location, ...SHARED(300) } });
    return new Response(injectHead(html, renderHead(site, seo)), { status, headers: { ...HTML, ...SHARED(status === 200 ? 300 : 60) } });
  } catch (err) {
    // The API is asleep or down: the app as visitors get it, which fills in the same by itself.
    console.error(`SEO of ${pathname}: ${err.message}`);
    return new Response(html, { status: 200, headers: { ...HTML, 'Cache-Control': 'no-store' } });
  }
};

// ---------- robots.txt ----------

/**
 * Not a lock: private pages are protected by the sign-in. Made without the API, so it answers even when that is down
 * (a robots.txt that fails stops Google from crawling the whole site).
 * @param {SeoSite} site
 * @param {{ open?: boolean }} [options] open: false on a test deployment, which search engines should leave alone.
 */
export const robotsTxt = (site, { open = true } = {}) =>
  open
    ? ['User-agent: *', 'Allow: /', ...PRIVATE_PATHS.flatMap((p) => [`Disallow: ${p}$`, `Disallow: ${p}/`, `Disallow: ${p}?`]), '', `Sitemap: ${site.url}/sitemap.xml`, ''].join('\n')
    : 'User-agent: *\nDisallow: /\n';

export const robotsReply = (site, options) => new Response(robotsTxt(site, options), { headers: { ...TEXT, ...SHARED(3600) } });

// ---------- Sitemap ----------

/** @typedef {{ path: string; lastmod?: string | null }} SitemapEntry */

const day = (value) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : '');

const xml = (root, item, entries) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
    .map(({ loc, lastmod }) => `  <${item}><loc>${escapeHtml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</${item}>`)
    .join('\n')}\n</${root}>\n`;

/** @param {SeoSite} site @param {SitemapEntry[]} entries */
export const sitemapXml = (site, entries) => xml('urlset', 'url', entries.map(({ path, lastmod }) => ({ loc: absoluteUrl(site, path), lastmod: day(lastmod) })).filter((e) => e.loc));

/** @param {SeoSite} site @param {{ name: string; lastmod?: string | null }[]} files */
export const sitemapIndexXml = (site, files) => xml('sitemapindex', 'sitemap', files.map(({ name, lastmod }) => ({ loc: `${site.url}/sitemaps/${name}.xml`, lastmod: day(lastmod) })));

/** The pages that don't come from the database. No date: nothing says when they last changed. */
export const staticEntries = () => [
  { path: '/' },
  ...Object.entries(STATIC_PAGES)
    .filter(([path, page]) => page.index !== false && !NOINDEX_PATHS.includes(path))
    .map(([path]) => ({ path })),
];

/**
 * /sitemap.xml (`name` empty): the list of the files. /sitemaps/<name>.xml: "pages", or "products-1" and the like,
 * whose entries the API lists (GET /api/v1/seo/sitemap).
 * @param {{ site: SeoSite; ask: Ask; name?: string }} request
 */
export const sitemapReply = async ({ site, ask, name = '' }) => {
  const send = (body) => new Response(body, { headers: { ...XML, ...SHARED(600) } });
  if (name === 'pages') return send(sitemapXml(site, staticEntries()));
  const file = name.match(/^([a-z]{1,20})-(\d{1,4})$/);
  if (name && !file) return new Response('Not found', { status: 404, headers: TEXT });
  try {
    if (!name) return send(sitemapIndexXml(site, [{ name: 'pages' }, ...(await read(ask, '/seo/sitemap')).files]));
    const found = await read(ask, `/seo/sitemap/${file[1]}?page=${file[2]}`);
    return found ? send(sitemapXml(site, found.entries)) : new Response('Not found', { status: 404, headers: TEXT });
  } catch (err) {
    // An error, not an empty sitemap: search engines keep the one they have and ask again.
    console.error(`Sitemap ${name || 'index'}: ${err.message}`);
    return new Response('Try again later', { status: 503, headers: { ...TEXT, 'Retry-After': '300', 'Cache-Control': 'no-store' } });
  }
};
