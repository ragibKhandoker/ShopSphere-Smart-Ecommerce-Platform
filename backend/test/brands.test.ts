// Brands: managing them, their pictures, brands on products, the public pages with filters, sorting and
// paging, and what happens to products when a brand is renamed, deactivated or deleted (docs/BRANDS.md).
//
//   npm test
//
// In-memory MongoDB; pictures go to a temporary folder (IMAGE_STORAGE_PROVIDER=local).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import zlib from 'node:zlib';
import type { AdminBrand } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-brands-'));
const UPLOAD_DIR = path.join(TMP, 'products');
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  PRODUCT_WRITE_RATE_LIMIT: '100000',
  CATEGORY_WRITE_RATE_LIMIT: '100000',
  BRAND_WRITE_RATE_LIMIT: '100000',
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_UPLOAD_DIR: UPLOAD_DIR,
  IMAGE_HASHING_ENABLED: 'false', // else a new listing waits for its photos to be compared
  MAX_IMAGE_SIZE_MB: '0.05',
});
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Brand } = await import('../src/models/Brand.ts');
const { createBrandsFromProducts } = await import('../src/services/brands.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { admin: '', customer: '', seller: '' };
type Role = keyof typeof tokens;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const IMAGE = 'https://example.com/p.jpg';

const call = (method: Method, url: string, role?: Role) => {
  const req = request(app)[method](`/api/v1${url}`);
  return role ? req.set('Authorization', `Bearer ${tokens[role]}`) : req;
};
const ok = async (method: Method, url: string, role?: Role, body?: object) => {
  const req = call(method, url, role);
  const res = await (body ? req.send(body) : req);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const refused = async (status: number, code: string, method: Method, url: string, role?: Role, body?: object) => {
  const req = call(method, url, role);
  const res = await (body ? req.send(body) : req);
  assert.deepEqual([res.status, res.body.code, res.body.success], [status, code, false], JSON.stringify(res.body));
  return res.body;
};

const add = async (name: string, extra: object = {}): Promise<AdminBrand> => (await ok('post', '/brands', 'admin', { name, ...extra })).brand;
const product = (title: string, brand: AdminBrand | null, extra: Record<string, unknown> = {}) =>
  Product.create({ title, brand: brand?.name ?? '', brandId: brand?.id ?? null, category: 'phones', price: 100, stock: 5, image: IMAGE, ...extra });
const titles = async (query = '', slug = 'samsung'): Promise<string[]> =>
  (await ok('get', `/brands/${slug}/products${query}`)).products.map((p: { title: string }) => p.title);
const names = (body: { brands: { name: string }[] }) => body.brands.map((b) => b.name);

/** A real PNG. `width` makes two of them different. */
const png = (width = 40) => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(20, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const pixels = zlib.deflateSync(Buffer.alloc((width * 3 + 1) * 20, 90));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
};
const files = () => (fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => f.endsWith('.png')) : []);
const fileOf = (url: string) => path.basename(url);

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Brand.init(), Product.init()]);
  const base = { name: 'Rahim Ahmed', password: PASSWORD, phone: '+8801712345678', isEmailVerified: true };
  await User.create({ ...base, email: 'admin@example.com', role: 'admin' });
  await User.create({ ...base, email: 'customer@example.com', role: 'customer' });
  await User.create({
    ...base,
    email: 'seller@example.com',
    role: 'seller',
    seller: { shopName: 'Gadget House', slug: 'gadget-house', businessType: 'individual', status: 'approved' },
  });
  for (const role of Object.keys(tokens) as Role[]) {
    tokens[role] = (await ok('post', '/auth/login', undefined, { email: `${role}@example.com`, password: PASSWORD })).data.accessToken;
  }
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(TMP, { recursive: true, force: true });
});
beforeEach(async () => {
  await Promise.all([Brand.deleteMany(), Product.deleteMany(), Category.deleteMany()]);
  await Category.create([
    { name: 'Phones', slug: 'phones', order: 1 },
    { name: 'Audio', slug: 'audio', order: 2 },
  ]);
});

// ---------- Managing brands ----------

describe('managing brands', () => {
  it('an admin creates, reads and updates a brand', async () => {
    const made = await add('Samsung', { description: 'Phones <b>and</b> more', website: 'https://www.samsung.com' });
    assert.deepEqual([made.slug, made.isActive, made.description, made.website], ['samsung', true, 'Phones and more', 'https://www.samsung.com']);

    const { brand } = await ok('put', `/brands/${made.id}`, 'admin', { description: 'New text', website: '' });
    assert.deepEqual([brand.name, brand.slug, brand.description, brand.website], ['Samsung', 'samsung', 'New text', '']);
    assert.equal((await ok('get', `/admin/brands/${made.id}`, 'admin')).brand.description, 'New text');
    await refused(404, 'BRAND_NOT_FOUND', 'put', `/brands/${new mongoose.Types.ObjectId()}`, 'admin', { name: 'X' });
    await refused(400, 'INVALID_BRAND_ID', 'put', '/brands/nope', 'admin', { name: 'X' });
  });

  it('names and slugs are unique, whatever the capitals', async () => {
    const samsung = await add('Samsung');
    const other = await add('Other');
    assert.ok((await refused(409, 'DUPLICATE_NAME', 'post', '/brands', 'admin', { name: ' SAMSUNG ' })).errors.name);
    assert.ok((await refused(409, 'DUPLICATE_SLUG', 'post', '/brands', 'admin', { name: 'Sam', slug: 'samsung' })).errors.slug);
    await refused(409, 'DUPLICATE_NAME', 'put', `/brands/${other.id}`, 'admin', { name: 'samsung' });
    await refused(409, 'DUPLICATE_SLUG', 'put', `/brands/${other.id}`, 'admin', { slug: 'samsung' });
    // Its own name in other capitals is no clash.
    assert.equal((await ok('put', `/brands/${samsung.id}`, 'admin', { name: 'SAMSUNG' })).brand.name, 'SAMSUNG');
    // The same slug from another name: the next free one.
    assert.equal((await add('Other!')).slug, 'other-2');
    // Several at once: one is made.
    const all = await Promise.all(Array.from({ length: 8 }, () => call('post', '/brands', 'admin').send({ name: 'Race' })));
    assert.deepEqual(all.map((r) => r.status).sort(), [201, ...Array(7).fill(409)]);
  });

  it('checks every field', async () => {
    const bad = async (body: object, field: string) =>
      assert.ok((await refused(400, 'VALIDATION_ERROR', 'post', '/brands', 'admin', body)).errors[field], field);
    await bad({}, 'name');
    await bad({ name: 'x'.repeat(41) }, 'name');
    await bad({ name: '<script>' }, 'name');
    await bad({ name: 'A', slug: 'Not a slug' }, 'slug');
    await bad({ name: 'A', slug: 'search' }, 'slug');
    await bad({ name: 'আড়ং' }, 'slug');
    await bad({ name: 'A', website: 'javascript:alert(1)' }, 'website');
    await bad({ name: 'A', description: 'x'.repeat(1001) }, 'description');
    await refused(400, 'VALIDATION_ERROR', 'post', '/brands', 'admin', { name: 'A', productCount: 5 });
    assert.equal((await call('post', '/brands', 'admin').send({ name: { $gt: '' } })).status, 400);
    // A brand called "Search" doesn't take the address of the search.
    assert.equal((await add('Search')).slug, 'search-2');
  });

  it('only admins can manage brands', async () => {
    const { id } = await add('Samsung');
    const calls: [Method, string, object?][] = [
      ['post', '/brands', { name: 'Mine' }],
      ['put', `/brands/${id}`, { name: 'Mine' }],
      ['patch', `/brands/${id}/status`, { isActive: false }],
      ['delete', `/brands/${id}`],
      ['get', '/admin/brands'],
      ['get', `/admin/brands/${id}`],
    ];
    for (const [method, url, body] of calls) {
      assert.equal((await call(method, url).send(body)).status, 401, `${method} ${url} signed out`);
      for (const role of ['customer', 'seller'] as const) assert.equal((await call(method, url, role).send(body)).status, 403, `${method} ${url} ${role}`);
    }
    assert.equal(await Brand.countDocuments({ name: 'Samsung', isActive: true }), 1);
  });

  it('the admin list searches, filters and pages', async () => {
    for (const name of ['Apple', 'Samsung', 'Sony']) await add(name);
    await ok('patch', `/brands/${(await Brand.findOne({ slug: 'sony' }))!._id}/status`, 'admin', { isActive: false });
    const all = await ok('get', '/admin/brands', 'admin');
    assert.deepEqual([names(all), all.counts], [['Apple', 'Samsung', 'Sony'], { all: 3, active: 2, inactive: 1 }]);
    assert.deepEqual(names(await ok('get', '/admin/brands?search=s&status=inactive', 'admin')), ['Sony']);
    const second = await ok('get', '/admin/brands?limit=2&page=2', 'admin');
    assert.deepEqual([names(second), second.pages], [['Sony'], 2]);
  });
});

describe('logo and banner', () => {
  const send = (method: 'post' | 'put', url: string, data: object) => call(method, url, 'admin').field('data', JSON.stringify(data));

  it('are uploaded, replaced and removed, and old files are deleted', async () => {
    const made = await send('post', '/brands', { name: 'Samsung' }).attach('logo', png(30), 'logo.png').attach('banner', png(60), 'banner.png');
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const { id, logo, banner } = made.body.brand;
    assert.deepEqual(files().sort(), [fileOf(logo), fileOf(banner)].sort());
    assert.equal((await request(app).get(logo)).status, 200);
    assert.equal((await ok('get', '/brands/samsung')).brand.banner, banner);

    const changed = await send('put', `/brands/${id}`, {}).attach('logo', png(31), 'new.png');
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.brand.banner, banner);
    assert.deepEqual(files().sort(), [fileOf(changed.body.brand.logo), fileOf(banner)].sort());

    const removed = await ok('put', `/brands/${id}`, 'admin', { banner: '' });
    assert.deepEqual([removed.brand.banner, files()], ['', [fileOf(changed.body.brand.logo)]]);
    await ok('delete', `/brands/${id}`, 'admin');
    assert.deepEqual(files(), []);
  });

  it('refuses other files, and keeps nothing of a failed save', async () => {
    const notImage = await send('post', '/brands', { name: 'A' }).attach('logo', png(), 'a.png').attach('banner', Buffer.from('<svg/>'), { filename: 'b.png', contentType: 'image/png' });
    assert.deepEqual([notImage.status, notImage.body.code, Object.keys(notImage.body.errors)], [415, 'UNSUPPORTED_IMAGE_TYPE', ['banner']]);
    const gif = await send('post', '/brands', { name: 'A' }).attach('logo', png(), { filename: 'a.gif', contentType: 'image/gif' });
    assert.deepEqual([gif.status, Object.keys(gif.body.errors)], [415, ['logo']]);
    const twice = await send('post', '/brands', { name: 'A' }).attach('logo', png(), 'a.png').attach('logo', png(50), 'b.png');
    assert.equal(twice.status, 400);
    const other = await send('post', '/brands', { name: 'A' }).attach('images', png(), 'a.png');
    assert.equal(other.body.code, 'UNEXPECTED_FILE');
    const invalid = await send('post', '/brands', { name: '' }).attach('logo', png(), 'a.png');
    assert.equal(invalid.status, 400);
    assert.deepEqual([files(), await Brand.countDocuments()], [[], 0]);
  });
});

// ---------- Brands on products ----------

describe('brands on products', () => {
  const data = { title: 'Galaxy S25', category: 'phones', price: 999, stock: 3, image: IMAGE };

  it('admins and sellers choose a brand by id, or none', async () => {
    const [samsung, apple] = [await add('Samsung'), await add('Apple')];
    for (const role of ['admin', 'seller'] as const) {
      const { product: made } = await ok('post', '/products', role, { ...data, brandId: samsung.id });
      assert.deepEqual([made.brand, made.brandId], ['Samsung', samsung.id]);
      const { product: moved } = await ok('put', `/products/${made.id}`, role, { brandId: apple.id });
      assert.deepEqual([moved.brand, moved.brandId], ['Apple', apple.id]);
      const { product: none } = await ok('put', `/products/${made.id}`, role, { brandId: null });
      assert.deepEqual([none.brand, none.brandId], ['', null]);
      // Other changes leave the brand alone.
      await ok('put', `/products/${made.id}`, role, { brandId: samsung.id });
      assert.equal((await ok('put', `/products/${made.id}`, role, { price: 900 })).product.brandId, samsung.id);
    }
    await ok('post', '/products', 'seller', data);
    assert.deepEqual((await titles()).length, 2);
  });

  it('refuses brands that don’t exist or aren’t offered', async () => {
    const hidden = await add('Hidden', { isActive: false });
    const unknown = String(new mongoose.Types.ObjectId());
    for (const role of ['admin', 'seller'] as const) {
      for (const brandId of [unknown, 'nope']) {
        const { errors } = await refused(400, 'VALIDATION_ERROR', 'post', '/products', role, { ...data, brandId });
        assert.ok(errors.brand ?? errors.brandId);
      }
    }
    // Inactive brands are for admins; names outside the list too.
    await refused(400, 'VALIDATION_ERROR', 'post', '/products', 'seller', { ...data, brandId: hidden.id });
    await refused(400, 'VALIDATION_ERROR', 'post', '/products', 'seller', { ...data, brand: 'hidden' });
    await refused(400, 'VALIDATION_ERROR', 'post', '/products', 'seller', { ...data, brand: 'Made up' });
    assert.equal((await ok('post', '/products', 'admin', { ...data, brandId: hidden.id })).product.brand, 'Hidden');
    const { product: typed } = await ok('post', '/products', 'admin', { ...data, brand: 'Made up' });
    assert.deepEqual([typed.brand, typed.brandId], ['Made up', null]);
  });

  it('a name in the list is linked to its brand', async () => {
    const samsung = await add('Samsung');
    const { product: made } = await ok('post', '/products', 'seller', { ...data, brand: 'samsung' });
    assert.deepEqual([made.brand, made.brandId], ['Samsung', samsung.id]);
  });

  it('a seller can still edit a product whose brand was deactivated, and keeps it', async () => {
    const samsung = await add('Samsung');
    const { product: made } = await ok('post', '/products', 'seller', { ...data, brandId: samsung.id });
    await ok('patch', `/brands/${samsung.id}/status`, 'admin', { isActive: false });
    const { product: saved } = await ok('put', `/products/${made.id}`, 'seller', { title: 'Galaxy S25 Ultra', brandId: samsung.id });
    assert.deepEqual([saved.title, saved.brandId], ['Galaxy S25 Ultra', samsung.id]);
  });

  it('products without a brand work everywhere', async () => {
    const plain = await product('Plain mug', null);
    // As saved before brands existed: the fields aren't there at all.
    await Product.collection.updateOne({ _id: plain._id }, { $unset: { brand: 1, brandId: 1 } });
    const { brand, brandPage } = await ok('get', `/products/${plain.id}`);
    assert.deepEqual([brand, brandPage], ['', null]);
    const list = await ok('get', '/products?facets=true&search=mug');
    assert.deepEqual([list.total, list.facets.brands], [1, []]);
    assert.deepEqual(await ok('get', '/products/brands'), []);
    await ok('put', `/products/${plain.id}`, 'admin', { price: 150 });
  });

  it('products from before the brand list are linked when their brand is added', async () => {
    const legacy = [await product('Old A', null, { brand: 'SAMSUNG' }), await product('Old B', null, { brand: 'Samsung' })];
    await product('Other', null, { brand: 'Samsung Gear' });
    const res = await ok('post', '/brands', 'admin', { name: 'Samsung' });
    assert.deepEqual([res.linkedProducts, res.brand.productCount], [2, 2]);
    assert.match(res.message, /2 products already named/);
    assert.deepEqual((await Product.find({ _id: { $in: legacy } })).map((p) => p.brand), ['Samsung', 'Samsung']);
  });

  it('create-brands adds a brand for every name and can run again', async () => {
    await product('A', null, { brand: 'Sony' });
    await product('B', null, { brand: 'Sony' });
    await product('C', null, { brand: 'sony' });
    await product('D', null, { brand: 'L’Oréal' });
    await product('E', null);
    assert.deepEqual(await createBrandsFromProducts(), { created: 2, linked: 4 });
    assert.deepEqual(await createBrandsFromProducts(), { created: 0, linked: 0 });
    assert.deepEqual((await Brand.find().sort('nameKey')).map((b) => [b.name, b.slug]), [['L’Oréal', 'l-oreal'], ['Sony', 'sony']]);
  });
});

// ---------- Customers ----------

describe('public brand pages', () => {
  it('lists active brands with the products customers can see', async () => {
    const samsung = await add('Samsung');
    await add('Apple');
    await add('Hidden', { isActive: false });
    await product('Live', samsung);
    await product('Draft', samsung, { status: 'draft' });
    await product('Unlisted', samsung, { visibility: 'unlisted' });
    await product('Not approved', samsung, { isActive: false });
    const res = await ok('get', '/brands');
    assert.deepEqual(res.brands.map((b: { name: string; productCount: number }) => [b.name, b.productCount]), [['Apple', 0], ['Samsung', 1]]);
    assert.deepEqual([res.total, res.page, res.pages], [2, 1, 1]);
    assert.ok(!('isActive' in res.brands[0]) && !('nameKey' in res.brands[0]));
    assert.deepEqual(await titles(), ['Live']);
    const { brands } = await ok('get', '/admin/brands?search=samsung', 'admin');
    assert.deepEqual([brands[0].productCount, brands[0].totalProductCount], [1, 4]);
  });

  it('searches by name and pages', async () => {
    for (const name of ['Apple', 'Big Samsung', 'Samsung', 'Sony', 'C++ Audio']) await add(name);
    await add('Samsonite', { isActive: false });
    assert.deepEqual(names(await ok('get', '/brands?search=SAMS')), ['Big Samsung', 'Samsung']);
    assert.deepEqual(names(await ok('get', `/brands?search=${encodeURIComponent('c++')}`)), ['C++ Audio']);
    assert.deepEqual(names(await ok('get', '/brands/search?q=sam')), ['Samsung', 'Big Samsung']);
    assert.equal((await ok('get', '/brands/search')).brands.length, 5);
    const page = await ok('get', '/brands?limit=2&page=3');
    assert.deepEqual([names(page), page.total, page.pages], [['Sony'], 5, 3]);
  });

  it('inactive and unknown brands are 404 everywhere', async () => {
    const samsung = await add('Samsung');
    const item = await product('Galaxy', samsung);
    assert.deepEqual((await ok('get', `/products/${item.id}`)).brandPage, { name: 'Samsung', slug: 'samsung', logo: '' });
    assert.deepEqual(await ok('get', '/products/brands'), [{ name: 'Samsung', count: 1, slug: 'samsung', logo: '' }]);

    await ok('patch', `/brands/${samsung.id}/status`, 'admin', { isActive: false });
    for (const url of ['/brands/samsung', '/brands/samsung/products', '/brands/nope', '/brands/nope/products', '/brands/Not%20A%20Slug']) {
      await refused(404, 'BRAND_NOT_FOUND', 'get', url);
    }
    assert.deepEqual([names(await ok('get', '/brands')), names(await ok('get', '/brands/search?q=sam'))], [[], []]);
    assert.deepEqual(await ok('get', '/products/brands'), []);
    // The product itself stays for sale, without a link to the brand.
    assert.equal((await ok('get', `/products/${item.id}`)).brandPage, null);
    assert.equal((await ok('get', '/products')).total, 1);

    await ok('patch', `/brands/${samsung.id}/status`, 'admin', { isActive: true });
    assert.deepEqual(await titles(), ['Galaxy']);
    assert.equal((await ok('get', '/brands/SAMSUNG')).brand.name, 'Samsung');
  });

  it('filters together, sorts and counts', async () => {
    const samsung = await add('Samsung');
    await product('S25', samsung, { price: 1000, oldPrice: 1250, rating: 4.8, reviews: 10, sold: 5, createdAt: new Date('2026-01-01') });
    await product('A15', samsung, { price: 200, rating: 3.9, reviews: 90, sold: 90, createdAt: new Date('2026-03-01') });
    await product('Buds', samsung, { price: 100, oldPrice: 200, rating: 4.2, sold: 40, category: 'audio', createdAt: new Date('2026-02-01') });
    await product('Old', samsung, { price: 50, rating: 2, stock: 0, sold: 1, createdAt: new Date('2025-01-01') });
    await product('iPhone', await add('Apple'), { price: 1500 });

    assert.deepEqual(await titles('?sort=newest'), ['A15', 'Buds', 'S25', 'Old']);
    assert.deepEqual(await titles('?sort=price_asc'), ['Old', 'Buds', 'A15', 'S25']);
    assert.deepEqual(await titles('?sort=price_desc'), ['S25', 'A15', 'Buds', 'Old']);
    assert.deepEqual(await titles('?sort=rating'), ['S25', 'Buds', 'A15', 'Old']);
    assert.deepEqual(await titles('?sort=popular'), ['A15', 'Buds', 'S25', 'Old']);
    assert.deepEqual((await titles('?sort=discount')).slice(0, 2), ['Buds', 'S25']);
    assert.deepEqual(await titles('?category=audio'), ['Buds']);
    assert.deepEqual(await titles('?minPrice=100&maxPrice=500&sort=price_asc'), ['Buds', 'A15']);
    assert.deepEqual(await titles('?rating=4&sort=price_asc'), ['Buds', 'S25']);
    assert.deepEqual(await titles('?stock=out_of_stock'), ['Old']);
    assert.deepEqual(await titles('?deal=sale&category=phones&stock=in_stock&minPrice=500&rating=4&sort=price_desc'), ['S25']);
    const res = await ok('get', '/brands/samsung/products?deal=sale');
    assert.equal(res.total, 2);
    assert.deepEqual(res.facets.categories.map((c: { slug: string; count: number }) => [c.slug, c.count]), [['phones', 1], ['audio', 1]]);
    await refused(400, 'INVALID_QUERY', 'get', '/brands/samsung/products?minPrice=9&maxPrice=1');
    await refused(400, 'INVALID_QUERY', 'get', '/brands/samsung/products?sort=random');
  });

  it('pages, 12 at a time, keeping filters and order', async () => {
    const samsung = await add('Samsung');
    await Promise.all(Array.from({ length: 30 }, (_, i) => product(`P${String(i).padStart(2, '0')}`, samsung, { price: 100 + i, ...(i >= 28 && { stock: 0 }) })));
    const pages = await Promise.all([1, 2, 3].map((page) => ok('get', `/brands/samsung/products?stock=in_stock&sort=price_asc&page=${page}`)));
    assert.deepEqual(pages.map((p) => [p.products.length, p.total, p.pages]), [[12, 28, 3], [12, 28, 3], [4, 28, 3]]);
    const all = pages.flatMap((p) => p.products.map((x: { title: string }) => x.title));
    assert.deepEqual(all, [...all].sort());
    assert.equal(new Set(all).size, 28);
  });
});

// ---------- Keeping products in step ----------

describe('changing a brand that has products', () => {
  it('a rename shows on its products and keeps its address', async () => {
    const brand = await add('Samsung');
    const item = await product('Galaxy', brand);
    const { brand: saved } = await ok('put', `/brands/${brand.id}`, 'admin', { name: 'Samsung Electronics' });
    assert.equal(saved.slug, 'samsung');
    assert.equal((await Product.findById(item._id))!.brand, 'Samsung Electronics');
    assert.equal((await ok('get', '/products?brand=samsung%20electronics')).total, 1);
  });

  it('can’t be deleted by accident', async () => {
    const samsung = await add('Samsung');
    const apple = await add('Apple');
    const item = await product('Galaxy', samsung, { status: 'draft' });
    const res = await refused(409, 'BRAND_HAS_PRODUCTS', 'delete', `/brands/${samsung.id}`, 'admin');
    assert.equal(res.productCount, 1);
    await refused(400, 'INVALID_TARGET', 'delete', `/brands/${samsung.id}?moveProductsTo=${samsung.id}`, 'admin');
    await refused(400, 'INVALID_TARGET', 'delete', `/brands/${samsung.id}?moveProductsTo=${new mongoose.Types.ObjectId()}`, 'admin');
    await refused(400, 'INVALID_TARGET', 'delete', `/brands/${samsung.id}?moveProductsTo=nope`, 'admin');
    assert.equal(await Brand.countDocuments(), 2);

    const moved = await ok('delete', `/brands/${samsung.id}?moveProductsTo=${apple.id}`, 'admin');
    assert.equal(moved.changedProducts, 1);
    assert.deepEqual([(await Product.findById(item._id))!.brand, String((await Product.findById(item._id))!.brandId)], ['Apple', apple.id]);

    const left = await ok('delete', `/brands/${apple.id}?removeFromProducts=true`, 'admin');
    assert.match(left.message, /1 product now has no brand/);
    const after = await Product.findById(item._id);
    assert.deepEqual([after!.brand, after!.brandId], ['', null]);
    await refused(404, 'BRAND_NOT_FOUND', 'delete', `/brands/${apple.id}`, 'admin');
  });
});
