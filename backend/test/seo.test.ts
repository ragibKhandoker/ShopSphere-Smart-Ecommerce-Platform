// Search engines: metadata, structured data, robots.txt, the sitemap and a product's SEO fields (docs/SEO.md).
//
//   npm test
//
// In-memory MongoDB. The website's own part (frontend/seo) is plain functions; here they ask this API.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { seoSite } from '../../frontend/seo/config.mjs';
import { categorySeo, fixedSeo, headTags, homeSeo, productSeo } from '../../frontend/seo/pages.mjs';
import { crawlerPage, injectHead, pageSeo, renderHead, robotsTxt, sitemapReply } from '../../frontend/seo/server.mjs';

const MANY = '100000';
Object.assign(process.env, { NODE_ENV: 'test', JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'), LOGIN_RATE_LIMIT: MANY });
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Review } = await import('../src/models/Review.ts');

const PASSWORD = 'Secret123';
const site = seoSite({}, 'https://shop.test');
const HTML = '<html><head>\n    <title>App</title>\n    <meta name="description" content="Default" />\n    <meta property="og:title" content="App" />\n  </head><body></body></html>';

const ask = async (path: string) => {
  const res = await request(app).get(`/api/v1${path}`);
  return { status: res.status, data: res.status === 200 ? res.body : null };
};
const open = (path: string) => {
  const url = new URL(path, site.url);
  return crawlerPage({ site, ask, html: HTML, pathname: url.pathname, params: url.searchParams });
};
const ldOf = (html: string) => [...html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]) as Record<string, never>);

let mongo: MongoMemoryServer;
const tokens = { admin: '', seller: '' };
let sellerId: mongoose.Types.ObjectId;
const base = { category: 'phones', brand: 'Acme', description: 'A phone for every day.', price: 1000, stock: 5, image: 'https://img.test/a.jpg' };

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const phones = await Category.create({ name: 'Phones', slug: 'phones' });
  await Category.create({ name: 'Android', slug: 'android', parentId: phones._id });
  await User.create({ name: 'Admin', email: 'admin@test.dev', password: PASSWORD, role: 'admin' });
  const seller = await User.create({ name: 'Seller', email: 'seller@test.dev', password: PASSWORD, role: 'seller', seller: { shopName: 'Gadget House', slug: 'gadget-house', status: 'approved' } });
  sellerId = seller._id as mongoose.Types.ObjectId;
  for (const who of ['admin', 'seller'] as const) {
    const res = await request(app).post('/api/v1/auth/login').set('X-Requested-With', 'XMLHttpRequest').send({ email: `${who}@test.dev`, password: PASSWORD });
    tokens[who] = res.body.data.accessToken;
  }
  await Product.create([
    // A rating without reviews behind it, as in the demo data.
    { ...base, title: 'Acme One', slug: 'acme-one', rating: 4.8, reviews: 1240 },
    { ...base, title: 'Reviewed phone', slug: 'reviewed', seller: seller._id },
    { ...base, title: 'Sold out phone', slug: 'sold-out', stock: 0 },
    { ...base, title: '</script><script>alert(1)</script> "Evil" $& phone', slug: 'evil' },
    { ...base, title: 'Draft phone', slug: 'draft-phone', status: 'draft' },
    { ...base, title: 'Unlisted phone', slug: 'unlisted-phone', visibility: 'unlisted' },
    { ...base, title: 'Held phone', slug: 'held-phone', moderation: { status: 'flagged' } },
    { ...base, title: 'Hidden phone', slug: 'hidden-phone', isActive: false },
  ]);
  const reviewed = await Product.findOne({ slug: 'reviewed' });
  await Review.create(
    [5, 4].map((rating) => ({ user: new mongoose.Types.ObjectId(), product: reviewed?._id, seller: sellerId, order: new mongoose.Types.ObjectId(), rating, comment: 'Private words', productTitle: 'Reviewed phone' })),
  );
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('metadata', () => {
  it('has one title, description, canonical and robots tag, for this page', async () => {
    const res = await open('/product/acme-one?utm_source=x&fbclid=1');
    const html = await res.text();
    assert.equal(res.status, 200);
    for (const tag of [/<title>/g, /name="description"/g, /rel="canonical"/g, /name="robots"/g, /property="og:title"/g]) assert.equal(html.match(tag)?.length, 1);
    assert.match(html, /<link rel="canonical" href="https:\/\/shop\.test\/product\/acme-one"/);
    assert.match(html, /<title>Acme One Price in Bangladesh \| ShopSphere<\/title>/);
    assert.match(html, /property="og:type" content="product"/);
  });

  it('names the shop as configured', () => {
    const other = seoSite({ VITE_SITE_NAME: 'Other Shop', VITE_SITE_URL: 'https://other.test/' }, 'http://localhost');
    assert.match(homeSeo(other).title, /^Other Shop/);
    assert.equal(headTags(other, homeSeo(other)).canonical, 'https://other.test/');
  });

  it('keeps private pages, searches and filtered lists out, and gives page 2 its own address', () => {
    for (const path of ['/admin/products', '/seller', '/checkout', '/login']) assert.equal(fixedSeo(site, path)?.index, false, path);
    assert.equal(fixedSeo(site, '/shop', new URLSearchParams('q=phone'))?.index, false);
    assert.equal(fixedSeo(site, '/shop', new URLSearchParams('sort=price_asc'))?.path, '/shop');
    const details = { category: { name: 'Phones', path: 'phones', productCount: 3 }, breadcrumbs: [{ name: 'Phones', path: 'phones' }] };
    assert.equal(categorySeo(site, details, new URLSearchParams('page=2&sort=newest')).path, '/category/phones?page=2');
    assert.equal(categorySeo(site, details, new URLSearchParams('brand=Acme')).index, false);
    assert.equal(categorySeo(site, { ...details, category: { ...details.category, productCount: 0 } }).index, false);
  });

  it('answers 404 for what does not exist, and never shows what is not public', async () => {
    for (const path of ['/product/nothing', '/product/draft-phone', '/product/held-phone', '/product/hidden-phone', '/category/nothing', '/brand/nothing', '/store/nothing', '/help/nothing', '/no-such-page', '/product/%E0%A4%A']) {
      const res = await open(path);
      assert.equal(res.status, 404, path);
      const html = await res.text();
      assert.match(html, /noindex/, path);
      assert.doesNotMatch(html, /Draft phone|Held phone|Hidden phone|canonical/, path);
    }
    assert.match(await (await open('/product/unlisted-phone')).text(), /noindex/);
  });

  it('sends an id, or a category by its short address, to the one address', async () => {
    const product = await Product.findOne({ slug: 'acme-one' });
    const res = await open(`/product/${product?._id}`);
    assert.deepEqual([res.status, res.headers.get('location')], [301, '/product/acme-one']);
    await Product.create({ ...base, title: 'Android phone', slug: 'android-phone', category: 'android' });
    const moved = await open('/category/android');
    assert.deepEqual([moved.status, moved.headers.get('location')], [301, '/category/phones/android']);
  });

  it('gives the plain app when the API is down', async () => {
    const res = await crawlerPage({ site, ask: () => Promise.reject(new Error('down')), html: HTML, pathname: '/product/acme-one', params: new URLSearchParams() });
    assert.deepEqual([res.status, await res.text()], [200, HTML]);
  });
});

describe('structured data', () => {
  it('describes the product as it is, without made-up ratings', async () => {
    const [product, crumbs] = ldOf(await (await open('/product/acme-one')).text()) as unknown as [Record<string, never>, { '@type': string; itemListElement: { name: string }[] }];
    const offer = product.offers as { price: string; priceCurrency: string; availability: string };
    assert.equal(product['@type'], 'Product');
    assert.deepEqual([offer.price, offer.priceCurrency, offer.availability], ['1000', 'BDT', 'https://schema.org/InStock']);
    assert.equal(product.aggregateRating, undefined);
    assert.equal(product.gtin, undefined);
    assert.deepEqual(crumbs.itemListElement.map((c) => c.name), ['Home', 'Shop', 'Phones', 'Acme One']);
    const [soldOut] = ldOf(await (await open('/product/sold-out')).text());
    assert.equal((soldOut.offers as { availability: string }).availability, 'https://schema.org/OutOfStock');
  });

  it('counts real reviews, and says nothing about who wrote them', async () => {
    const html = await (await open('/product/reviewed')).text();
    const rating = ldOf(html)[0].aggregateRating as { ratingValue: number; reviewCount: number };
    assert.deepEqual([rating.ratingValue, rating.reviewCount], [4.5, 2]);
    assert.doesNotMatch(html, /Private words/);
  });

  it('can’t be broken out of by a product’s name', async () => {
    const html = await (await open('/product/evil')).text();
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(ldOf(html)[0].name, /^<\/script><script>alert\(1\)<\/script> "Evil" \$& phone$/);
    assert.equal(injectHead(HTML, renderHead(site, { title: '$& $1', index: true })).includes('<title>$&amp; $1</title>'), true);
  });

  it('promises a campaign price only until the campaign ends or sells out', () => {
    const product = { id: '1', slug: 'a', title: 'A', price: 80, stock: 1 } as Parameters<typeof productSeo>[1];
    const campaign = { endsAt: '2027-01-05T10:00:00.000Z', soldOut: false } as NonNullable<typeof product.campaign>;
    const until = (c: typeof campaign | null) => ((productSeo(site, { ...product, campaign: c }).jsonLd?.[0] as { offers: { priceValidUntil?: string } }).offers.priceValidUntil);
    assert.deepEqual([until(campaign), until({ ...campaign, soldOut: true }), until(null)], ['2027-01-05', undefined, undefined]);
  });

  it('describes the shop and its search on the home page', async () => {
    const { seo } = await pageSeo(site, ask, '/', new URLSearchParams());
    assert.deepEqual(seo?.jsonLd?.map((d) => (d as { '@type': string })['@type']), ['Organization', 'WebSite']);
  });
});

describe('robots.txt and the sitemap', () => {
  it('keeps crawlers out of private pages, and test deployments out altogether', () => {
    const text = robotsTxt(site);
    assert.match(text, /^Disallow: \/admin\/$/m);
    assert.match(text, /^Sitemap: https:\/\/shop\.test\/sitemap\.xml$/m);
    assert.doesNotMatch(text, /\/api/);
    assert.match(robotsTxt(site, { open: false }), /^Disallow: \/$/m);
  });

  it('lists public pages only, with their real dates', async () => {
    const index = await (await sitemapReply({ site, ask })).text();
    assert.match(index, /<loc>https:\/\/shop\.test\/sitemaps\/pages\.xml<\/loc>/);
    assert.match(index, /sitemaps\/products-1\.xml/);
    const products = await (await sitemapReply({ site, ask, name: 'products-1' })).text();
    assert.match(products, /<loc>https:\/\/shop\.test\/product\/acme-one<\/loc><lastmod>\d{4}-/);
    assert.doesNotMatch(products, /draft|unlisted|held|hidden|changefreq|priority/);
    assert.match(await (await sitemapReply({ site, ask, name: 'stores-1' })).text(), /\/store\/gadget-house/);
    const pages = await (await sitemapReply({ site, ask, name: 'pages' })).text();
    assert.doesNotMatch(pages, /for-you|login|admin|checkout/);
  });

  it('answers 404 for a file that isn’t there and 503, not an empty sitemap, when the API is down', async () => {
    assert.equal((await sitemapReply({ site, ask, name: 'products-9' })).status, 404);
    assert.equal((await sitemapReply({ site, ask, name: 'orders-1' })).status, 404);
    const down = await sitemapReply({ site, ask: async () => ({ status: 500, data: null }) });
    assert.deepEqual([down.status, down.headers.get('retry-after')], [503, '300']);
  });
});

describe('a product’s SEO fields', () => {
  const put = (who: 'admin' | 'seller', id: unknown, body: object) =>
    request(app).put(`/api/v1/products/${id}`).set('X-Requested-With', 'XMLHttpRequest').set('Authorization', `Bearer ${tokens[who]}`).send(body);

  it('are set and emptied by admins, and keywords stay with the team', async () => {
    const product = await Product.findOne({ slug: 'sold-out' });
    const saved = await put('admin', product?._id, { seoTitle: 'My title', seoDescription: 'My description', seoKeywords: ['Phone Price', 'phone price'] });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.product.seoKeywords, ['phone price']);
    const shown = await request(app).get('/api/v1/products/sold-out');
    assert.deepEqual([shown.body.seoTitle, shown.body.seoKeywords], ['My title', undefined]);
    assert.match(await (await open('/product/sold-out')).text(), /<title>My title<\/title>/);
    await put('admin', product?._id, { seoTitle: '', seoDescription: null });
    assert.equal((await request(app).get('/api/v1/products/sold-out')).body.seoTitle, undefined);
  });

  it('are refused from a seller', async () => {
    const own = await Product.findOne({ slug: 'reviewed' });
    assert.equal((await put('seller', own?._id, { seoTitle: 'Mine' })).status, 400);
  });

  it('take only a page of this shop as the original', async () => {
    const copy = await Product.findOne({ slug: 'evil' });
    for (const canonicalPath of ['https://elsewhere.test/a', '//elsewhere.test', '/product/draft-phone', '/product/none', '/admin']) {
      assert.equal((await put('admin', copy?._id, { canonicalPath })).status, 400, canonicalPath);
    }
    assert.equal((await put('admin', copy?._id, { canonicalPath: '/product/acme-one' })).status, 200);
    assert.match(await (await open('/product/evil')).text(), /rel="canonical" href="https:\/\/shop\.test\/product\/acme-one"/);
    assert.doesNotMatch(await (await sitemapReply({ site, ask, name: 'products-1' })).text(), /\/product\/evil/);
  });
});
