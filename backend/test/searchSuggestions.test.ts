// The suggestions under the search box, and the search they share with the shop (docs/SEARCH.md).
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { SearchSuggestion } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');

let mongod: MongoMemoryServer;

const call = (path: string, query: Record<string, string | number>) => request(app).get(`/api/v1/products${path}`).query(query);
const suggest = async (search: string, extra: Record<string, string | number> = {}): Promise<SearchSuggestion[]> => {
  const res = await call('/search-suggestions', { search, ...extra });
  assert.equal(res.status, 200, `${search}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.success, true);
  return res.body.suggestions;
};
const titles = async (search: string, extra = {}) => (await suggest(search, extra)).map((s) => s.title);
const inShop = async (search: string): Promise<string[]> =>
  (await call('', { search, limit: 100 })).body.products.map((p: { title: string }) => p.title);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init()]);
  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  await Category.create([
    { name: 'Smartphones', slug: 'phones', parentId: electronics._id },
    { name: 'Home & Living', slug: 'home' },
    { name: 'Secret things', slug: 'secret', isActive: false },
  ]);
  const product = (title: string, brand: string, category: string, extra: Record<string, unknown> = {}) => ({
    title, brand, category, price: 1000, stock: 5, image: 'https://example.com/p.jpg', costPrice: 700, ...extra,
  });
  await Product.create([
    product('Samsung Galaxy S25 Ultra', 'Samsung', 'phones', { price: 80_000, oldPrice: 100_000, reviews: 5 }),
    product('Samsung Galaxy Buds', 'Samsung', 'electronics', { reviews: 50, stock: 0 }),
    product('Case for Samsung', 'Spigen', 'phones', { reviews: 900 }),
    product('iPhone 16', 'Apple', 'phones', { availability: 'coming_soon' }),
    product('Lamp 50% (C++ edition) $5', 'Lumina', 'home', { tags: ['floor light'], subcategory: 'Lighting' }),
    product('জামদানি শাড়ি', 'Aarong', 'home'),
    product('Hidden gem', 'Nobody', 'secret'),
    product('Samsung draft', 'Samsung', 'phones', { status: 'draft' }),
    product('Samsung archived', 'Samsung', 'phones', { status: 'archived' }),
    product('Samsung unlisted', 'Samsung', 'phones', { visibility: 'unlisted' }),
    product('Samsung of a blocked seller', 'Samsung', 'phones', { isActive: false }),
    ...Array.from({ length: 12 }, (_, i) => product(`Cup number ${i}`, 'Cuppa', 'home')),
  ]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('search suggestions', () => {
  it('finds names by a part of them, whatever the capitals, best match first', async () => {
    const expected = ['Samsung Galaxy Buds', 'Samsung Galaxy S25 Ultra', 'Case for Samsung'];
    for (const search of ['sam', 'SAMS', 'Samsung', '  samsung ']) assert.deepEqual(await titles(search), expected, search);
    assert.deepEqual(await titles('Samsung Galaxy S25 Ultra'), ['Samsung Galaxy S25 Ultra']);
    assert.deepEqual(await titles('alaxy s2'), ['Samsung Galaxy S25 Ultra'], 'also inside a word');
    assert.deepEqual(await titles('জাম'), ['জামদানি শাড়ি']);
  });

  it('finds words in any order, in different fields', async () => {
    assert.deepEqual(await titles('ultra   galaxy'), ['Samsung Galaxy S25 Ultra']);
    assert.deepEqual(await titles('apple smartphones'), ['iPhone 16']);
    assert.deepEqual(await titles('galaxy nokia'), [], 'every word counts');
  });

  it('finds brands, categories by name with their sub-categories, subcategories and tags', async () => {
    assert.deepEqual(await titles('apple'), ['iPhone 16']);
    assert.deepEqual((await titles('smartphones')).sort(), ['Case for Samsung', 'Samsung Galaxy S25 Ultra', 'iPhone 16']);
    assert.equal((await titles('electronics')).length, 4);
    assert.deepEqual(await titles('lighting'), ['Lamp 50% (C++ edition) $5']);
    assert.deepEqual(await titles('floor'), ['Lamp 50% (C++ edition) $5']);
    assert.deepEqual(await titles('secret'), ['Hidden gem'], 'its own slug only: hidden categories aren’t looked up by name');
  });

  it('stays in the chosen category', async () => {
    assert.deepEqual(await titles('samsung', { category: 'phones' }), ['Samsung Galaxy S25 Ultra', 'Case for Samsung']);
    assert.equal((await titles('samsung', { category: 'electronics' })).length, 3);
    assert.deepEqual(await titles('samsung', { category: 'home' }), []);
  });

  it('sends only what a suggestion shows', async () => {
    const [{ id, ...rest }] = await suggest('ultra');
    assert.ok(mongoose.isValidObjectId(id));
    assert.deepEqual(rest, {
      title: 'Samsung Galaxy S25 Ultra', brand: 'Samsung', categoryName: 'Smartphones', price: 80_000, oldPrice: 100_000,
      discount: 20, image: 'https://example.com/p.jpg', stock: 5, availability: 'available',
    });
    const [buds] = await suggest('buds');
    assert.ok(!('oldPrice' in buds), 'no discount, no old price');
    assert.equal((await suggest('hidden gem'))[0].categoryName, '');
  });

  it('limits the list: 8, or up to 10 when asked', async () => {
    assert.equal((await suggest('cup')).length, 8);
    assert.equal((await suggest('cup', { limit: 3 })).length, 3);
    assert.equal((await suggest('cup', { limit: 500 })).length, 10);
  });

  it('needs two characters', async () => {
    for (const search of ['', ' ', 's', ' s ']) assert.deepEqual(await suggest(search), [], `"${search}"`);
    assert.equal((await request(app).get('/api/v1/products/search-suggestions')).status, 200);
  });

  it('takes special characters as text', async () => {
    for (const search of ['50%', '(c++', 'c++ edition)', '$5']) assert.deepEqual(await titles(search), ['Lamp 50% (C++ edition) $5'], search);
    for (const search of ['.*', '$$', '$title', '$$ROOT x', '[a-z', '\\', '\\\\', '{"$ne":1}', '<script>', 'a\0b', '😀😀', '?:', '^sam', 'x'.repeat(500)]) {
      assert.deepEqual(await titles(search), [], search);
      assert.deepEqual(await inShop(search), [], `in the shop: ${search}`);
    }
  });

  it('refuses bad parameters', async () => {
    for (const query of ['limit=0', 'limit=x', 'search=a&search=b']) {
      const res = await request(app).get(`/api/v1/products/search-suggestions?${query}`);
      assert.deepEqual([res.status, res.body.code], [400, 'INVALID_QUERY'], query);
    }
  });

  it('agrees with the results page: the same products in the same order', async () => {
    for (const search of ['sam', 'ultra galaxy', 'smartphones', 'lamp', 'apple smartphones']) {
      assert.deepEqual(await titles(search), await inShop(search), search);
    }
  });
});
