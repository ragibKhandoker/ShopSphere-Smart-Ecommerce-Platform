// Category system tests: the hierarchy and its rules, who may change it, safe deletion,
// pictures, and the category pages' product lists (filters, sorting, paging).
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
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { png } from './pictures.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-categories-'));
const UPLOAD_DIR = path.join(TMP, 'products');
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  PRODUCT_WRITE_RATE_LIMIT: '100000',
  CATEGORY_WRITE_RATE_LIMIT: '100000',
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_UPLOAD_DIR: UPLOAD_DIR,
  MAX_IMAGE_SIZE_MB: '0.05',
});
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Brand } = await import('../src/models/Brand.ts');
const { default: Category } = await import('../src/models/Category.js');
const { default: Banner } = await import('../src/models/Banner.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { linkProductsToCategories } = await import('../src/services/categoryTree.ts');
const { default: seedIfEmpty } = await import('../src/seed/seedIfEmpty.js');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { admin: '', customer: '', seller: '' };
type Role = keyof typeof tokens;

interface CategoryJson {
  id: string;
  name: string;
  slug: string;
  path: string;
  image: string;
  parentId: string | null;
  level: number;
  isActive: boolean;
  productCount: number;
  totalProductCount?: number;
  children: CategoryJson[];
}

const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, role?: Role) => {
  const req = request(app)[method](url);
  return role ? req.set('Authorization', `Bearer ${tokens[role]}`) : req;
};

const add = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await call('post', '/api/v1/categories', 'admin').send({ name, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.category as CategoryJson;
};

/** Electronics > Mobiles > Android, Electronics > Laptops, Fashion */
const addTree = async () => {
  const electronics = await add('Electronics', { displayOrder: 1 });
  const mobiles = await add('Mobiles', { parentId: electronics.id, displayOrder: 1 });
  const android = await add('Android Phones', { parentId: mobiles.id });
  const laptops = await add('Laptops', { parentId: electronics.id, displayOrder: 2 });
  const fashion = await add('Fashion', { displayOrder: 2 });
  return { electronics, mobiles, android, laptops, fashion };
};

const addProduct = (title: string, category: string, extra: Record<string, unknown> = {}) =>
  Product.create({ title, brand: 'Generic', category, price: 100, stock: 5, image: 'https://example.com/p.jpg', ...extra });

const titles = (res: request.Response) => res.body.products.map((p: { title: string }) => p.title);

const localFiles = () => (fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => !f.startsWith('.')) : []);

// ---------- Setup ----------

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), User.init(), Category.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([Product, User, Category, Banner, Coupon].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  const base = { password: PASSWORD, isEmailVerified: true };
  await User.create([
    { ...base, name: 'Store Admin', email: 'admin@example.com', role: 'admin' },
    { ...base, name: 'Rahim Customer', email: 'customer@example.com', role: 'customer' },
    { ...base, name: 'Karim Seller', email: 'seller@example.com', role: 'seller', seller: { shopName: 'Karim Gadgets', slug: 'karim', status: 'approved' } },
  ]);
  for (const role of Object.keys(tokens) as Role[]) {
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
    tokens[role] = res.body.data.accessToken;
  }
});

// ---------- Creating and reading ----------

describe('category hierarchy', () => {
  it('creates main and nested categories, with paths and slugs', async () => {
    const { mobiles, android } = await addTree();
    assert.equal(mobiles.path, 'electronics/mobiles');
    assert.equal(android.path, 'electronics/mobiles/android-phones');
    assert.equal(android.level, 3);

    const tree = await call('get', '/api/v1/categories/tree');
    assert.deepEqual(tree.body.categories.map((c: CategoryJson) => c.name), ['Electronics', 'Fashion']);
    assert.deepEqual(tree.body.categories[0].children.map((c: CategoryJson) => c.name), ['Mobiles', 'Laptops']);

    const page = await call('get', '/api/v1/categories/slug/android-phones');
    assert.deepEqual(page.body.breadcrumbs.map((b: CategoryJson) => b.name), ['Electronics', 'Mobiles', 'Android Phones']);
    const children = await call('get', `/api/v1/categories/${mobiles.id}/children`);
    assert.deepEqual(children.body.categories.map((c: CategoryJson) => c.slug), ['android-phones']);
  });

  it('makes a free slug when none is typed, and refuses a typed one in use', async () => {
    const { electronics, fashion } = await addTree();
    assert.equal((await add('Accessories', { parentId: electronics.id })).slug, 'accessories');
    assert.equal((await add('Accessories', { parentId: fashion.id })).slug, 'fashion-accessories');
    const res = await call('post', '/api/v1/categories', 'admin').send({ name: 'Other', slug: 'fashion' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'DUPLICATE_SLUG');
    const twin = await call('post', '/api/v1/categories', 'admin').send({ name: 'fashion' });
    assert.equal(twin.body.code, 'DUPLICATE_NAME');
  });

  it('validates the fields', async () => {
    const res = await call('post', '/api/v1/categories', 'admin').send({
      name: '<b>', slug: 'Bad Slug!', description: 'x'.repeat(501), parentId: 'nope', displayOrder: -1, isActive: 'yes', image: 'javascript:alert(1)',
    });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.errors).sort(), ['description', 'displayOrder', 'image', 'isActive', 'name', 'parentId', 'slug']);
    const bangla = await call('post', '/api/v1/categories', 'admin').send({ name: 'পোশাক' });
    assert.ok(bangla.body.errors.slug, 'asks for a slug when the name has no Latin letters');
    assert.equal((await add('পোশাক', { slug: 'clothing-bd' })).slug, 'clothing-bd');
    // Operators and unknown fields never reach the database.
    const odd = await call('post', '/api/v1/categories', 'admin').send({ name: { $gt: '' }, slug: { $ne: 1 } });
    assert.equal(odd.status, 400);
  });

  it('lets only admins change categories', async () => {
    const { fashion } = await addTree();
    for (const role of [undefined, 'customer', 'seller'] as const) {
      const status = role ? 403 : 401;
      assert.equal((await call('post', '/api/v1/categories', role).send({ name: 'New' })).status, status);
      assert.equal((await call('put', `/api/v1/categories/${fashion.id}`, role).send({ name: 'New' })).status, status);
      assert.equal((await call('patch', `/api/v1/categories/${fashion.id}/status`, role).send({ isActive: false })).status, status);
      assert.equal((await call('delete', `/api/v1/categories/${fashion.id}`, role)).status, status);
      assert.equal((await call('get', '/api/v1/admin/categories', role)).status, status);
    }
  });

  it('answers unknown and invalid ids', async () => {
    assert.equal((await call('get', '/api/v1/categories/nope')).status, 400);
    assert.equal((await call('get', `/api/v1/categories/${new mongoose.Types.ObjectId()}`)).status, 404);
    assert.equal((await call('get', '/api/v1/categories/slug/nope/products')).status, 404);
  });
});

describe('editing categories', () => {
  it('refuses itself, a descendant, a missing category, or too deep a level as the parent', async () => {
    const { electronics, mobiles, android, fashion } = await addTree();
    const move = (id: string, parentId: string) => call('put', `/api/v1/categories/${id}`, 'admin').send({ parentId });
    for (const parent of [electronics.id, mobiles.id, android.id, String(new mongoose.Types.ObjectId())]) {
      const res = await move(electronics.id, parent);
      assert.equal(res.status, 400);
      assert.equal(res.body.code, 'INVALID_PARENT');
    }
    const level4 = await add('Samsung', { parentId: android.id });
    const tooDeep = await call('post', '/api/v1/categories', 'admin').send({ name: 'Galaxy', parentId: level4.id });
    assert.equal(tooDeep.body.code, 'INVALID_PARENT');
    assert.equal((await move(electronics.id, fashion.id)).body.code, 'INVALID_PARENT', 'its sub-categories would be too deep');

    const ok = await move(mobiles.id, fashion.id);
    assert.equal(ok.body.category.path, 'fashion/mobiles');
    const back = await call('put', `/api/v1/categories/${mobiles.id}`, 'admin').send({ parentId: null });
    assert.equal(back.body.category.level, 1);
  });

  it('keeps products and banners attached when the slug changes', async () => {
    const { mobiles } = await addTree();
    const product = await addProduct('Phone', 'mobiles');
    await Banner.create({ placement: 'hero', title: 'B', category: 'mobiles', image: 'https://example.com/b.jpg' });
    const res = await call('put', `/api/v1/categories/${mobiles.id}`, 'admin').send({ name: 'Smartphones', slug: 'smartphones', seoTitle: 'Buy phones' });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    assert.deepEqual(titles(await call('get', '/api/v1/categories/slug/smartphones/products')), ['Phone']);
    assert.deepEqual(titles(await call('get', '/api/v1/products?category=smartphones')), ['Phone']);
    assert.equal((await Product.findById(product._id))?.category, 'smartphones');
    assert.equal((await Banner.findOne())?.category, 'smartphones');
    assert.equal((await call('get', '/api/v1/categories/slug/smartphones')).body.category.seoTitle, 'Buy phones');
  });

  it('shops keep their category when its slug changes, and move along when it is deleted', async () => {
    const { mobiles, laptops } = await addTree();
    const shopCategory = async () => (await call('get', '/api/v1/stores/karim')).body.store.category;
    await User.updateOne({ email: 'seller@example.com' }, { $set: { 'seller.category': 'laptops' } });
    await call('put', `/api/v1/categories/${laptops.id}`, 'admin').send({ slug: 'notebooks' });
    assert.deepEqual(await shopCategory(), { slug: 'notebooks', name: 'Laptops' });
    assert.equal((await call('delete', `/api/v1/categories/${laptops.id}?moveProductsTo=${mobiles.id}`, 'admin')).status, 200);
    assert.deepEqual(await shopCategory(), { slug: 'mobiles', name: 'Mobiles' });
  });

  it('two moves at once never put two categories inside each other', async () => {
    for (let i = 0; i < 5; i += 1) {
      const [a, b] = [await add(`One ${i}`), await add(`Two ${i}`)];
      const move = (id: string, parentId: string) => call('put', `/api/v1/categories/${id}`, 'admin').send({ parentId });
      const statuses = (await Promise.all([move(a.id, b.id), move(b.id, a.id)])).map((r) => r.status);
      assert.ok(statuses.every((s) => [200, 400, 409].includes(s)) && statuses.some((s) => s !== 200), statuses.join());
      const docs = await Category.find({ _id: { $in: [a.id, b.id] } }).lean();
      assert.ok(docs.some((d) => !d.parentId), 'one of them is still a main category');
    }
  });

  it('categories already inside each other are shown, and an admin can put them right', async () => {
    const { electronics, mobiles } = await addTree();
    await Category.updateOne({ _id: electronics.id }, { $set: { parentId: mobiles.id } });
    const list = (await call('get', '/api/v1/admin/categories', 'admin')).body.categories as CategoryJson[];
    assert.equal(list.length, 5);
    const top = list.find((c) => [electronics.id, mobiles.id].includes(c.id) && c.parentId === null)!;
    const saved = await call('put', `/api/v1/categories/${top.id}`, 'admin').send({ parentId: null });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await Category.findById(top.id))?.parentId, null);
  });

  it('a rename without a new slug keeps the link', async () => {
    const { mobiles } = await addTree();
    const res = await call('put', `/api/v1/categories/${mobiles.id}`, 'admin').send({ name: 'Phones & Tablets' });
    assert.equal(res.body.category.slug, 'mobiles');
  });

  it('hides an inactive category, its sub-categories and their pages, but not from admins', async () => {
    const { electronics, mobiles, android } = await addTree();
    await addProduct('Android phone', 'android-phones');
    await addProduct('Laptop', 'laptops');
    const off = await call('patch', `/api/v1/categories/${mobiles.id}/status`, 'admin').send({ isActive: false });
    assert.equal(off.body.category.isActive, false);

    const list = (await call('get', '/api/v1/categories')).body as CategoryJson[];
    assert.deepEqual(list.map((c) => c.slug), ['electronics', 'laptops', 'fashion']);
    assert.equal(list[0].productCount, 1);
    assert.equal((await call('get', `/api/v1/categories/${android.id}`)).status, 404);
    assert.equal((await call('get', '/api/v1/categories/slug/mobiles/products')).status, 404);
    assert.deepEqual(titles(await call('get', `/api/v1/categories/${electronics.id}/products`)), ['Laptop']);
    assert.equal((await call('get', '/api/v1/admin/categories', 'admin')).body.categories.length, 5);

    await call('patch', `/api/v1/categories/${mobiles.id}/status`, 'admin').send({ isActive: true });
    assert.equal((await call('get', `/api/v1/categories/${electronics.id}/products`)).body.total, 2);
    assert.equal((await call('patch', `/api/v1/categories/${mobiles.id}/status`, 'admin').send({ isActive: 'no' })).status, 400);
  });
});

// ---------- Deleting ----------

describe('deleting categories', () => {
  it('is blocked by sub-categories and by products, even drafts', async () => {
    const { electronics, laptops } = await addTree();
    const parent = await call('delete', `/api/v1/categories/${electronics.id}`, 'admin');
    assert.equal(parent.status, 409);
    assert.equal(parent.body.code, 'CATEGORY_HAS_CHILDREN');
    assert.match(parent.body.message, /2 sub-categories \(Mobiles, Laptops\)/);

    await addProduct('Draft laptop', 'laptops', { status: 'draft' });
    const used = await call('delete', `/api/v1/categories/${laptops.id}`, 'admin');
    assert.equal(used.status, 409);
    assert.equal(used.body.code, 'CATEGORY_HAS_PRODUCTS');
    assert.equal(used.body.productCount, 1);
    assert.equal(await Category.countDocuments(), 5);
  });

  it('moves the products to another category when asked to', async () => {
    const { laptops, mobiles } = await addTree();
    await addProduct('Laptop', 'laptops');
    for (const target of [laptops.id, 'nope', String(new mongoose.Types.ObjectId())]) {
      assert.equal((await call('delete', `/api/v1/categories/${laptops.id}?moveProductsTo=${target}`, 'admin')).status, 400);
    }
    const res = await call('delete', `/api/v1/categories/${laptops.id}?moveProductsTo=${mobiles.id}`, 'admin');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.movedProducts, 1);
    assert.deepEqual(titles(await call('get', '/api/v1/categories/slug/mobiles/products')), ['Laptop']);
  });

  it('is blocked by a promo code that still works for it', async () => {
    const { fashion } = await addTree();
    const code = await Coupon.create({ code: 'FASHION50', category: 'promo', type: 'percentage', value: 50, status: 'active', minPurchase: 0, categories: [fashion.id] });
    const remove = () => call('delete', `/api/v1/categories/${fashion.id}`, 'admin');
    const blocked = await remove();
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'CATEGORY_HAS_PROMO_CODES');
    assert.match(blocked.body.message, /FASHION50/);

    const promo = async () => (await call('get', `/api/v1/admin/promo-codes/${code._id}`, 'admin')).body.promoCode;
    assert.equal((await promo()).everything, false);
    await Coupon.updateOne({ _id: code._id }, { $set: { status: 'disabled' } });
    assert.equal((await remove()).status, 200);
    // Its only category is gone: that doesn't make it a code for the whole store.
    const { everything, categories } = await promo();
    assert.deepEqual([everything, categories], [false, []]);
  });

  it('deletes an empty category and its picture', async () => {
    const { fashion } = await addTree();
    await call('put', `/api/v1/categories/${fashion.id}`, 'admin').attach('images', png(), { filename: 'a.png', contentType: 'image/png' });
    assert.equal(localFiles().length, 1);
    await Banner.create({ placement: 'hero', title: 'B', category: 'fashion', image: 'https://example.com/b.jpg' });
    assert.equal((await call('delete', `/api/v1/categories/${fashion.id}`, 'admin')).status, 200);
    assert.equal(localFiles().length, 0);
    assert.equal((await Banner.findOne())?.category, '');
    assert.equal((await call('delete', `/api/v1/categories/${fashion.id}`, 'admin')).status, 404);
  });
});

// ---------- Pictures ----------

describe('category pictures', () => {
  const upload = (method: 'post' | 'put', url: string, data: object, files: Buffer[], type = 'image/png', name = 'pic.png') => {
    const req = call(method, url, 'admin').field('data', JSON.stringify(data));
    for (const f of files) req.attach('images', f, { filename: name, contentType: type });
    return req;
  };

  it('uploads, replaces and removes the picture', async () => {
    const res = await upload('post', '/api/v1/categories', { name: 'Toys' }, [png()]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { id, image } = res.body.category as CategoryJson;
    assert.match(image, /^\/api\/uploads\/products\/.+\.webp$/);
    assert.equal((await request(app).get(image)).status, 200);

    const replaced = await upload('put', `/api/v1/categories/${id}`, {}, [png(60)]);
    assert.notEqual(replaced.body.category.image, image);
    assert.equal(localFiles().length, 1, 'the old file is gone');

    const removed = await call('put', `/api/v1/categories/${id}`, 'admin').send({ image: '' });
    assert.equal(removed.body.category.image, '');
    assert.equal(localFiles().length, 0);
  });

  it('refuses fake, oversized and extra files, saving nothing', async () => {
    const fake = await upload('post', '/api/v1/categories', { name: 'Toys' }, [Buffer.from('<script>')]);
    assert.equal(fake.status, 415);
    assert.equal((await upload('post', '/api/v1/categories', { name: 'Toys' }, [Buffer.from('x')], 'image/svg+xml', 'x.svg')).status, 415);
    assert.equal((await upload('post', '/api/v1/categories', { name: 'Toys' }, [png(40, 40, 60_000)])).status, 413);
    assert.equal((await upload('post', '/api/v1/categories', { name: 'Toys' }, [png(), png(41)])).status, 400);
    assert.equal(await Category.countDocuments(), 0);
    assert.equal(localFiles().length, 0);
  });
});

// ---------- Category products ----------

describe('category products', () => {
  beforeEach(async () => {
    await addTree();
    await addProduct('Pixel', 'android-phones', { brand: 'Google', price: 500, rating: 4.5, reviews: 10, sold: 5 });
    await addProduct('Galaxy', 'mobiles', { brand: 'Samsung', price: 900, rating: 4.8, reviews: 50, sold: 50 });
    await addProduct('Old phone', 'mobiles', { brand: 'samsung', price: 100, stock: 0, rating: 3, sold: 1 });
    await addProduct('ThinkPad', 'laptops', { brand: 'Lenovo', price: 1500, rating: 4, sold: 20 });
    await addProduct('Soon', 'laptops', { brand: 'Lenovo', price: 2000, availability: 'coming_soon' });
    await addProduct('Shirt', 'fashion', { price: 20 });
    await addProduct('Draft phone', 'mobiles', { status: 'draft' });
    await addProduct('Unlisted phone', 'mobiles', { visibility: 'unlisted' });
  });
  const get = (query = '', slug = 'electronics') => call('get', `/api/v1/categories/slug/${slug}/products${query}`);

  it('lists the category and its sub-categories, without hidden products', async () => {
    const res = await get();
    assert.deepEqual(titles(res).sort(), ['Galaxy', 'Old phone', 'Pixel', 'Soon', 'ThinkPad']);
    assert.deepEqual(titles(await get('', 'android-phones')), ['Pixel']);
    assert.deepEqual(res.body.facets.price, { min: 100, max: 2000 });
    const samsung = res.body.facets.brands.find((b: { name: string }) => b.name.toLowerCase() === 'samsung');
    assert.equal(samsung.count, 2, 'one brand whatever the capitals');
    assert.ok(!JSON.stringify(res.body).includes('costPrice'));
  });

  it('filters by price, brand, rating and stock, together', async () => {
    assert.deepEqual(titles(await get('?minPrice=500&maxPrice=900')).sort(), ['Galaxy', 'Pixel']);
    assert.deepEqual(titles(await get('?brand=Google&brand=Lenovo')).sort(), ['Pixel', 'Soon', 'ThinkPad']);
    assert.deepEqual(titles(await get('?brand=google,samsung&inStock=true')).sort(), ['Galaxy', 'Pixel']);
    assert.deepEqual(titles(await get('?rating=4.5')).sort(), ['Galaxy', 'Pixel']);
    assert.ok(!titles(await get('?inStock=true')).includes('Soon'), 'not on sale yet');
    const none = await get('?brand=Nokia');
    assert.equal(none.body.total, 0);
    assert.equal(none.body.facets.brands.length, 3, 'the panel keeps its options');
  });

  it('sorts and pages without repeats', async () => {
    assert.deepEqual(titles(await get('?sortBy=price&sortOrder=asc')), ['Old phone', 'Pixel', 'Galaxy', 'ThinkPad', 'Soon']);
    assert.equal(titles(await get('?sortBy=price&sortOrder=desc'))[0], 'Soon');
    assert.equal(titles(await get('?sortBy=newest'))[0], 'Soon');
    assert.equal(titles(await get('?sortBy=popularity'))[0], 'Galaxy');
    assert.equal(titles(await get('?sortBy=rating'))[0], 'Galaxy');
    const pages = await Promise.all([1, 2, 3].map((p) => get(`?limit=2&page=${p}`)));
    assert.equal(pages[0].body.pages, 3);
    assert.equal(new Set(pages.flatMap(titles)).size, 5);
  });

  it('refuses invalid parameters', async () => {
    for (const q of ['minPrice=abc', 'minPrice=-1', 'minPrice=9&maxPrice=1', 'rating=9', 'inStock=maybe', 'sortBy=__proto__', 'sortBy=price&sortOrder=up']) {
      const res = await get(`?${q}`);
      assert.equal(res.status, 400, q);
      assert.equal(res.body.code, 'INVALID_QUERY');
    }
    assert.equal((await get('?brand=.*')).body.total, 0, 'a brand is text, not a pattern');
  });

  it('the shop filters by a main category, and search still works', async () => {
    assert.equal((await call('get', '/api/v1/products?category=electronics')).body.total, 5);
    assert.equal((await call('get', '/api/v1/products?category=unknown')).body.total, 0);
    assert.deepEqual(titles(await call('get', '/api/v1/products?search=thinkpad')), ['ThinkPad']);
    assert.equal(titles(await call('get', '/api/v1/products?sort=price_asc'))[0], 'Shirt');
    const admin = await call('get', '/api/v1/admin/products?category=mobiles', 'admin');
    assert.equal(admin.body.total, 5, 'drafts and unlisted ones too, with the sub-category');
  });

  it('the product page says where the product sits', async () => {
    const pixel = await Product.findOne({ title: 'Pixel' });
    const res = await call('get', `/api/v1/products/${pixel!._id}`);
    assert.deepEqual(res.body.categoryPath.map((c: CategoryJson) => c.path), ['electronics', 'electronics/mobiles', 'electronics/mobiles/android-phones']);
  });
});

// ---------- Products and older data ----------

describe('products and their category', () => {
  // Sellers choose from the brand list.
  before(() => Brand.create({ name: 'X', nameKey: 'x', slug: 'x' }));

  const seller = (method: 'post' | 'put', url: string, category: string) =>
    call(method, url, 'seller').send({ title: 'Seller phone', brand: 'X', category, price: 50, stock: 1, image: 'https://example.com/s.jpg' });

  it('creating and editing a product sets its category reference', async () => {
    const { mobiles, laptops } = await addTree();
    const res = await seller('post', '/api/v1/products', 'mobiles');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.product.categoryId, mobiles.id);
    const moved = await seller('put', `/api/v1/products/${res.body.product.id}`, 'laptops');
    assert.equal(moved.body.product.categoryId, laptops.id);
    assert.equal((await seller('post', '/api/v1/products', 'nope')).status, 400);
  });

  it('sellers can’t pick a hidden category, but can still edit a product already in one', async () => {
    const { mobiles } = await addTree();
    const { id } = (await seller('post', '/api/v1/products', 'mobiles')).body.product;
    await call('patch', `/api/v1/categories/${mobiles.id}/status`, 'admin').send({ isActive: false });
    assert.equal((await seller('post', '/api/v1/products', 'mobiles')).status, 400);
    assert.equal((await seller('put', `/api/v1/products/${id}`, 'mobiles')).status, 200);
  });

  it('links products from before categories had ids, once', async () => {
    await Category.collection.insertOne({ slug: 'old', name: 'Old', image: 'https://example.com/o.jpg', order: 1 });
    await Product.collection.insertMany([
      { title: 'Legacy', brand: 'X', category: 'old', price: 1, stock: 1, image: 'https://example.com/l.jpg' },
      { title: 'Lost', brand: 'X', category: 'gone', price: 1, stock: 1, image: 'https://example.com/l.jpg' },
    ]);
    assert.equal(await linkProductsToCategories(), 1);
    assert.equal(await linkProductsToCategories(), 0);
    assert.deepEqual(titles(await call('get', '/api/v1/categories/slug/old/products')), ['Legacy']);
  });

  it('a fresh database gets the demo hierarchy, with every product linked', async () => {
    await seedIfEmpty();
    const tree = (await call('get', '/api/v1/categories/tree')).body.categories as CategoryJson[];
    assert.deepEqual(tree[0].children.map((c) => c.slug), ['phones', 'laptops', 'audio']);
    assert.equal(await Product.countDocuments({ categoryId: null }), 0);
  });
});
