// Filtering, sorting and counting of the shop's product list (docs/PRODUCT_FILTERS.md).
//
//   npm test
//
// In-memory MongoDB. The category pages share the same service: see also categories.test.ts.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { ProductFacets } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');

let mongod: MongoMemoryServer;

const get = (query = '', path = '/api/v1/products') => request(app).get(`${path}${query && `?${query}`}`);
const titles = async (query: string, path?: string): Promise<string[]> => {
  const res = await get(query, path);
  assert.equal(res.status, 200, `${query}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.total, res.body.products.length, `${query}: the total counts the matches`);
  return res.body.products.map((p: { title: string }) => p.title);
};
const found = async (query: string, path?: string) => (await titles(query, path)).sort();
const facets = async (query = '', path?: string): Promise<ProductFacets> => (await get(`facets=true&${query}`, path)).body.facets;
const countsOf = (list: { slug: string; count: number }[]) => Object.fromEntries(list.map((c) => [c.slug, c.count]));

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init()]);

  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  await Category.create([
    { name: 'Phones', slug: 'phones', parentId: electronics._id },
    { name: 'Audio', slug: 'audio', parentId: electronics._id },
    { name: 'Fashion', slug: 'fashion' },
    { name: 'Hidden', slug: 'hidden', isActive: false },
  ]);

  const product = (title: string, brand: string, category: string, price: number, extra: Record<string, unknown> = {}) => ({
    title, brand, category, price, stock: 50, image: 'https://example.com/p.jpg', ...extra,
  });
  // One after another, so "newest" is the order of this list, from the bottom up.
  for (const p of [
    product('Galaxy S', 'Samsung', 'phones', 40_000, { oldPrice: 50_000, rating: 4.6, reviews: 90, sold: 70, isFlashSale: true }), // 20% off
    product('Galaxy A', 'samsung', 'phones', 15_000, { rating: 3.9, reviews: 40, sold: 200, stock: 4 }), // low: default alert (5)
    product('iPhone', 'Apple', 'phones', 120_000, { rating: 4.8, reviews: 300, sold: 90, stock: 0, isFeatured: true }),
    product('Buds', 'Samsung', 'audio', 8_000, { oldPrice: 16_000, rating: 4.1, reviews: 25, sold: 30, stock: 12, lowStockThreshold: 15, isBestSeller: true }), // 50% off
    product('Case for Galaxy', 'Spigen', 'phones', 900, { oldPrice: 900, rating: 2.5, reviews: 500, sold: 10 }), // same price: no discount
    product('T-Shirt', 'Aarong', 'fashion', 500, { rating: 1.2, reviews: 5, sold: 5, tags: ['cotton'], isNewArrival: true }),
    product('Phone X', 'Nothing', 'phones', 60_000, { availability: 'coming_soon' }),
    product('Draft', 'Samsung', 'phones', 1, { status: 'draft' }),
    product('Unlisted', 'Samsung', 'phones', 1, { visibility: 'unlisted' }),
  ]) await Product.create(p);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('each filter', () => {
  it('brand: one or several, whatever the capitals', async () => {
    assert.deepEqual(await found('brand=Samsung'), ['Buds', 'Galaxy A', 'Galaxy S']);
    assert.deepEqual(await found('brand=Samsung,Apple'), ['Buds', 'Galaxy A', 'Galaxy S', 'iPhone']);
    assert.deepEqual(await found('brand=Apple&brand=Aarong'), ['T-Shirt', 'iPhone']);
  });

  it('category: a main one with its sub-categories, or several', async () => {
    assert.equal((await titles('category=electronics')).length, 6);
    assert.deepEqual(await found('category=audio,fashion'), ['Buds', 'T-Shirt']);
    assert.deepEqual(await found('category=audio&category=FASHION'), ['Buds', 'T-Shirt']);
    assert.deepEqual(await found('category=audio,nope'), ['Buds'], 'an unknown one adds nothing');
    assert.deepEqual(await found('category=hidden'), []);
  });

  it('price: from, to, and both, with the limits included', async () => {
    assert.deepEqual(await found('minPrice=60000'), ['Phone X', 'iPhone']);
    assert.deepEqual(await found('maxPrice=900'), ['Case for Galaxy', 'T-Shirt']);
    assert.deepEqual(await found('minPrice=8000&maxPrice=15000'), ['Buds', 'Galaxy A']);
  });

  it('rating: that many stars or more', async () => {
    assert.deepEqual(await found('rating=4'), ['Buds', 'Galaxy S', 'iPhone']);
    assert.equal((await titles('rating=1')).length, 6, 'without the unrated one');
  });

  it('stock: from the real quantity and each product’s own alert level', async () => {
    assert.deepEqual(await found('stock=in_stock'), ['Buds', 'Case for Galaxy', 'Galaxy A', 'Galaxy S', 'T-Shirt']);
    assert.deepEqual(await found('inStock=true'), await found('stock=in_stock'));
    assert.deepEqual(await found('stock=low_stock'), ['Buds', 'Galaxy A']);
    assert.deepEqual(await found('stock=out_of_stock'), ['iPhone']);
    assert.deepEqual(await found('stock=low_stock,out_of_stock'), ['Buds', 'Galaxy A', 'iPhone']);
  });

  it('deal: real discounts and the labels admins set', async () => {
    assert.deepEqual(await found('deal=sale'), ['Buds', 'Galaxy S']);
    assert.deepEqual(await found('deal=flash'), ['Galaxy S']);
    assert.deepEqual(await found('deal=featured,best'), ['Buds', 'iPhone']);
    assert.deepEqual(await found('deal=new'), ['T-Shirt']);
  });
});

describe('filters together', () => {
  it('all have to match', async () => {
    const all = 'brand=Samsung&category=electronics&minPrice=5000&maxPrice=50000&rating=4&stock=in_stock&deal=sale';
    assert.deepEqual(await titles(`${all}&sort=price_asc`), ['Buds', 'Galaxy S']);
    assert.deepEqual(await titles(`${all}&sort=price_desc`), ['Galaxy S', 'Buds']);
    assert.deepEqual(await found(`${all}&category=audio`), ['Buds', 'Galaxy S'], 'audio is inside electronics');
    // Two filters that both look at the stock and the discount at once.
    assert.deepEqual(await found('stock=low_stock&deal=sale'), ['Buds']);
    assert.deepEqual(await found('search=galaxy&deal=sale'), ['Galaxy S']);
  });

  it('on a category page, `category` narrows it down and can’t leave it', async () => {
    const page = '/api/v1/categories/slug/electronics/products';
    assert.deepEqual(await found('category=audio', page), ['Buds']);
    assert.deepEqual(await found('category=fashion', page), []);
    assert.deepEqual(await found('stock=out_of_stock&sort=newest', page), ['iPhone']);
  });
});

describe('sorting', () => {
  const LISTS: [string, string[]][] = [
    ['sort=relevance', ['Case for Galaxy', 'iPhone', 'Galaxy S', 'Galaxy A', 'Buds', 'T-Shirt', 'Phone X']], // the usual order: most reviewed
    ['sort=price_asc', ['T-Shirt', 'Case for Galaxy', 'Buds', 'Galaxy A', 'Galaxy S', 'Phone X', 'iPhone']],
    ['sort=price_desc', ['iPhone', 'Phone X', 'Galaxy S', 'Galaxy A', 'Buds', 'Case for Galaxy', 'T-Shirt']],
    ['sort=newest', ['Phone X', 'T-Shirt', 'Case for Galaxy', 'Buds', 'iPhone', 'Galaxy A', 'Galaxy S']],
    ['sort=popular', ['Galaxy A', 'iPhone', 'Galaxy S', 'Buds', 'Case for Galaxy', 'T-Shirt', 'Phone X']],
    ['sort=rating', ['iPhone', 'Galaxy S', 'Buds', 'Galaxy A', 'Case for Galaxy', 'T-Shirt', 'Phone X']],
    ['sort=discount', ['Buds', 'Galaxy S', 'Galaxy A', 'iPhone', 'Case for Galaxy', 'T-Shirt', 'Phone X']], // 50%, 20%, then the most sold
  ];
  for (const [query, expected] of LISTS) {
    it(query, async () => {
      assert.deepEqual(await titles(query), expected);
      // Filtered: the same order, without the others.
      const some = new Set(await titles('stock=in_stock'));
      assert.deepEqual(await titles(`${query}&stock=in_stock`), expected.filter((t) => some.has(t)));
      // Page by page: nothing twice, nothing lost.
      const pages = await Promise.all([1, 2, 3, 4].map((page) => get(`${query}&limit=2&page=${page}`)));
      assert.deepEqual(pages.flatMap((p) => p.body.products.map((x: { title: string }) => x.title)), expected);
      assert.equal(pages[0].body.pages, 4);
    });
  }

  it('a search puts the best match first, unless another order is asked for', async () => {
    assert.deepEqual(await titles('search=galaxy'), ['Galaxy S', 'Galaxy A', 'Case for Galaxy']);
    assert.deepEqual(await titles('search=galaxy&sort=relevance'), ['Galaxy S', 'Galaxy A', 'Case for Galaxy']);
    assert.equal((await titles('search=galaxy&sort=price_asc'))[0], 'Case for Galaxy');
    assert.deepEqual(await titles('search=cotton'), ['T-Shirt']);
    assert.deepEqual(await titles('search=(.*'), [], 'text, not a pattern');
    assert.deepEqual(await titles('search=$title'), [], 'nor a field');
  });
});

describe('the options of the filter panel', () => {
  it('are sent only when asked for', async () => {
    assert.equal((await get()).body.facets, undefined);
  });

  it('count listed products', async () => {
    const f = await facets();
    assert.deepEqual(f.brands.map((b) => [b.name.toLowerCase(), b.count]), [['samsung', 3], ['aarong', 1], ['apple', 1], ['nothing', 1], ['spigen', 1]]);
    assert.deepEqual(countsOf(f.categories), { electronics: 6, phones: 5, audio: 1, fashion: 1 });
    assert.deepEqual(f.price, { min: 500, max: 120_000 });
    assert.deepEqual(f.ratings, [{ rating: 4, count: 3 }, { rating: 3, count: 4 }, { rating: 2, count: 5 }, { rating: 1, count: 6 }]);
    assert.deepEqual(f.stock, { in_stock: 5, low_stock: 2, out_of_stock: 1 });
    assert.deepEqual(f.deals, { sale: 2, flash: 1, featured: 1, best: 1, new: 1 });
  });

  it('follow the other filters, but not their own', async () => {
    const f = await facets('brand=Samsung&minPrice=10000');
    assert.deepEqual(f.brands.map((b) => b.count), [2, 1, 1], 'Samsung, Apple and Nothing from 10,000');
    assert.deepEqual(f.price, { min: 8_000, max: 40_000 }, 'every Samsung');
    assert.deepEqual(countsOf(f.categories), { electronics: 2, phones: 2 });
    assert.equal(f.stock.low_stock, 1);
  });

  it('each count is what choosing the option shows', async () => {
    const other = 'search=a&maxPrice=50000';
    const f = await facets(other);
    for (const b of f.brands) assert.equal((await titles(`${other}&brand=${b.name}`)).length, b.count, b.name);
    for (const c of f.categories) assert.equal((await titles(`${other}&category=${c.slug}`)).length, c.count, c.slug);
    for (const r of f.ratings) assert.equal((await titles(`${other}&rating=${r.rating}`)).length, r.count, `${r.rating} stars`);
    for (const [s, n] of Object.entries(f.stock)) assert.equal((await titles(`${other}&stock=${s}`)).length, n, s);
    for (const [d, n] of Object.entries(f.deals)) assert.equal((await titles(`${other}&deal=${d}`)).length, n, d);
  });

  it('are empty, not broken, when nothing matches', async () => {
    const f = await facets('search=zzz');
    assert.deepEqual([f.brands, f.categories, f.price, f.stock.in_stock], [[], [], null, 0]);
  });

  it('on a category page, stay inside the category', async () => {
    const f = await facets('', '/api/v1/categories/slug/electronics/products');
    assert.deepEqual(countsOf(f.categories), { electronics: 6, phones: 5, audio: 1 });
    assert.ok(!f.brands.some((b) => b.name === 'Aarong'));
  });
});

describe('bad requests', () => {
  it('answer 400 and name the parameter', async () => {
    for (const [query, field] of [
      ['stock=lots', 'stock'],
      ['stock=in_stock,lots', 'stock'],
      ['deal=__proto__', 'deal'],
      ['sort=sold', 'sort'],
      ['rating=five', 'rating'],
      ['minPrice=1e999', 'minPrice'],
      ['minPrice=5&maxPrice=1', 'minPrice'],
      ['facets=1', 'facets'],
    ]) {
      const res = await get(query);
      assert.equal(res.status, 400, query);
      assert.equal(res.body.code, 'INVALID_QUERY', query);
      assert.deepEqual(Object.keys(res.body.errors), [field], query);
    }
  });

  it('can’t smuggle in database operators', async () => {
    const everything = (await titles('')).length;
    for (const query of ['brand[$ne]=x', 'category[$gt]=', 'minPrice[$gt]=0', 'stock[$ne]=x']) {
      assert.equal((await titles(query)).length, everything, `${query} is not a parameter`);
    }
    assert.deepEqual(await titles(`brand=${encodeURIComponent('{"$ne":""}')}`), []);
    assert.deepEqual(await titles('brand=.*'), [], 'a brand is text, not a pattern');
    assert.deepEqual(await titles('category=$ne'), []);
  });

  it('a page past the end is empty, with the right total', async () => {
    const { body } = await get('page=99&limit=2&sort=discount');
    assert.deepEqual([body.products.length, body.total, body.pages], [0, 7, 4]);
  });
});

describe('database', () => {
  it('reads the sorted lists from an index instead of sorting every product', async () => {
    const { LISTED } = await import('../src/models/Product.js');
    for (const sort of [{ price: 1, _id: 1 }, { price: -1, _id: -1 }, { sold: -1, _id: -1 }, { reviews: -1, _id: -1 }, { rating: -1, reviews: -1, _id: -1 }, { createdAt: -1, _id: -1 }]) {
      const plan = JSON.stringify(await Product.find(LISTED).sort(sort as Record<string, 1 | -1>).limit(2).explain('queryPlanner'));
      const winning = plan.slice(plan.indexOf('winningPlan'), plan.indexOf('rejectedPlans'));
      assert.ok(winning.includes('IXSCAN') && !winning.includes('"SORT"'), JSON.stringify(sort));
    }
  });
});
