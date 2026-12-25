// Admin product management tests: create / edit / delete with multi-photo uploads,
// Cloudinary (a stand-in) with the local disk fallback, photo order / primary / removal,
// clean-up when something fails, and who may do what.
//
//   npm test
//
// In-memory MongoDB, a fake Cloudinary (records uploads and deletions), and a temporary
// folder as LOCAL_UPLOAD_DIR.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import sharp from 'sharp';
import { png } from './pictures.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-uploads-'));
const UPLOAD_DIR = path.join(TMP, 'products');

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.LOGIN_RATE_LIMIT = '100000';
process.env.PRODUCT_WRITE_RATE_LIMIT = '100000';
const BASE_ENV = {
  IMAGE_STORAGE_PROVIDER: 'cloudinary',
  ENABLE_LOCAL_FALLBACK: 'true',
  LOCAL_UPLOAD_DIR: UPLOAD_DIR,
  MAX_PRODUCT_IMAGES: '5',
  MAX_IMAGE_SIZE_MB: '0.05', // ~51 KB, so "too large" needs no big test files
};
const resetEnv = () => Object.assign(process.env, BASE_ENV);
resetEnv();
delete process.env.CLIENT_URL;

// ---------- A stand-in for Cloudinary ----------

const cloud = {
  configured: true,
  /** Fail every upload. */
  down: false,
  /** Refuse every photo as broken. */
  refuses: false,
  /** Fail uploads after this many have succeeded (partial failure). */
  failAfter: Infinity,
  uploads: 0,
  stored: new Set<string>(),
  destroyed: [] as string[],
};
let nextId = 0;

mock.module(new URL('../src/config/cloudinary.ts', import.meta.url).href, {
  namedExports: {
    isCloudinaryConfigured: () => cloud.configured,
    cloudinaryClient: () =>
      cloud.configured
        ? {
            uploader: {
              upload_stream: (options: { folder: string }, cb: (err?: { message: string }, res?: unknown) => void) => ({
                end: (buffer: Buffer) =>
                  setImmediate(() => {
                    if (cloud.refuses) return cb({ message: 'Invalid image file' });
                    if (cloud.down || cloud.uploads >= cloud.failAfter) return cb({ message: 'Service unavailable' });
                    cloud.uploads += 1;
                    const id = `${options.folder}/photo-${++nextId}`;
                    cloud.stored.add(id);
                    cb(undefined, {
                      public_id: id,
                      secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${id}.webp`,
                      width: 800,
                      height: 800,
                      format: 'webp',
                      bytes: buffer.length,
                    });
                  }),
              }),
              destroy: async (id: string) => {
                cloud.destroyed.push(id);
                return { result: cloud.stored.delete(id) ? 'ok' : 'not found' };
              },
            },
          }
        : null,
  },
});
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async () => {}, isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Brand } = await import('../src/models/Brand.ts');
const { default: Category } = await import('../src/models/Category.js');

// ---------- Test photos ----------

const jpeg = (width = 120, height = 90) =>
  sharp({ create: { width, height, channels: 3, background: '#cc8844' } }).jpeg().toBuffer();

type Photo = { buffer: Buffer; name: string; type: string };
const photo = (n: number, name = `photo-${n}.png`): Photo => ({ buffer: png(100 + n, 100 + n), name, type: 'image/png' });

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
let adminToken = '';
let customerToken = '';
let sellerToken = '';

const login = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};

const PRODUCT = {
  title: 'Premium Cotton T-Shirt',
  description: 'Soft, breathable cotton tee for everyday wear.',
  shortDescription: 'Everyday cotton tee',
  brand: 'UrbanWear',
  category: 'fashion',
  subcategory: 'T-shirts',
  regularPrice: 1500,
  discountPrice: 1200,
  costPrice: 600,
  stock: 40,
  lowStockThreshold: 5,
  tags: ['cotton', 'summer'],
  isFeatured: true,
  status: 'active',
  visibility: 'public',
};

/** A multipart request like the admin form sends: product fields as JSON in "data", photos in "images". */
const send = (method: 'post' | 'put', url: string, data: Record<string, unknown>, photos: Photo[] = [], token = adminToken) => {
  const req = request(app)[method](url).set('Authorization', `Bearer ${token}`).field('data', JSON.stringify(data));
  for (const p of photos) req.attach('images', p.buffer, { filename: p.name, contentType: p.type });
  return req;
};

const create = (data: Record<string, unknown> = PRODUCT, photos: Photo[] = [], token = adminToken) =>
  send('post', '/api/v1/products', data, photos, token);
const update = (id: string, data: Record<string, unknown>, photos: Photo[] = [], token = adminToken) =>
  send('put', `/api/v1/products/${id}`, data, photos, token);

/** Creates a product with `n` Cloudinary photos and returns its JSON. */
const productWithPhotos = async (n = 3, extra: Record<string, unknown> = {}) => {
  const res = await create({ ...PRODUCT, sku: undefined, ...extra }, Array.from({ length: n }, (_, i) => photo(i + 1)));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.product as ProductJson;
};

interface ImageJson {
  id: string;
  public_id: string;
  secure_url: string;
  provider: string;
  isPrimary: boolean;
  order: number;
}
interface ProductJson {
  id: string;
  image: string;
  images: ImageJson[];
  [key: string]: unknown;
}

const localFiles = () => (fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => !f.startsWith('.')) : []);

// ---------- Setup ----------

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), User.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(async () => {
  resetEnv();
  Object.assign(cloud, { configured: true, down: false, refuses: false, failAfter: Infinity, uploads: 0, destroyed: [] });
  cloud.stored.clear();
  mock.restoreAll();
  await Promise.all([Product.deleteMany({}), User.deleteMany({}), Category.deleteMany({})]);
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  await Category.create([
    { slug: 'fashion', name: 'Fashion', image: 'https://example.com/c.jpg' },
    { slug: 'audio', name: 'Audio', image: 'https://example.com/a.jpg' },
  ]);
  const base = { password: PASSWORD, isEmailVerified: true };
  await User.create([
    { ...base, name: 'Store Admin', email: 'admin@example.com', role: 'admin' },
    { ...base, name: 'Rahim Customer', email: 'customer@example.com', role: 'customer' },
    {
      ...base,
      name: 'Karim Seller',
      email: 'seller@example.com',
      role: 'seller',
      seller: { shopName: 'Karim Gadgets', slug: 'karim-gadgets', status: 'approved' },
    },
  ]);
  [adminToken, customerToken, sellerToken] = await Promise.all([
    login('admin@example.com'),
    login('customer@example.com'),
    login('seller@example.com'),
  ]);
});

// ---------- Creating ----------

describe('POST /api/v1/products', () => {
  it('1. creates a draft without photos, but an active product needs one', async () => {
    const draft = await create({ ...PRODUCT, status: 'draft' });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    assert.equal(draft.body.data.product.status, 'draft');
    assert.deepEqual(draft.body.data.product.images, []);

    const active = await create({ ...PRODUCT, title: 'Another tee' });
    assert.equal(active.status, 400);
    assert.match(active.body.errors.images, /at least one product photo/);
    // Drafts never show in the shop.
    const shop = await request(app).get('/api/v1/products');
    assert.equal(shop.body.total, 0);
    assert.equal((await request(app).get(`/api/v1/products/${draft.body.data.product.id}`)).status, 404);
  });

  it('2 + 6. creates a product with several photos on Cloudinary, in order, with the chosen primary', async () => {
    const res = await create(
      { ...PRODUCT, sku: 'tee-001', imageLayout: [{ file: 0 }, { file: 1, primary: true }, { file: 2 }] },
      [photo(1), { buffer: await jpeg(), name: 'side.jpg', type: 'image/jpeg' }, photo(3, 'back.png')],
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.success, true);
    assert.equal(res.body.message, 'Product created successfully');
    const p = res.body.data.product as ProductJson;
    assert.equal(p.images.length, 3);
    assert.deepEqual(p.images.map((i) => i.order), [0, 1, 2]);
    assert.deepEqual(p.images.map((i) => i.isPrimary), [false, true, false]);
    assert.ok(p.images.every((i) => i.provider === 'cloudinary' && i.public_id.startsWith('products/')));
    assert.ok(p.images.every((i) => i.secure_url.startsWith('https://res.cloudinary.com/')));
    // The shop's single photo is the primary one.
    assert.equal(p.image, p.images[1].secure_url);
    // Prices: the discount price is what the customer pays.
    assert.equal(p.price, 1200);
    assert.equal(p.oldPrice, 1500);
    assert.equal(p.regularPrice, 1500);
    assert.equal(p.discountPrice, 1200);
    assert.equal(p.discount, 20);
    assert.equal(p.sku, 'TEE-001');
    assert.equal(p.slug, 'premium-cotton-t-shirt');
    assert.equal(p.costPrice, 600);
    assert.equal(p.stockStatus, 'in_stock');
    assert.deepEqual(p.tags, ['cotton', 'summer']);
    assert.equal(cloud.uploads, 3);

    // The shop never sees the cost price.
    const shop = await request(app).get(`/api/v1/products/${p.id}`);
    assert.equal(shop.status, 200);
    assert.equal(shop.body.costPrice, undefined);
    assert.equal(shop.body.images.length, 3);
  });

  it('gives every product a unique slug', async () => {
    const a = await productWithPhotos(1);
    const b = await productWithPhotos(1);
    assert.equal(a.slug, 'premium-cotton-t-shirt');
    assert.match(String(b.slug), /^premium-cotton-t-shirt-[0-9a-f]{6}$/);
  });

  it('3. rejects files that are not JPG / PNG / WEBP, whatever they are called', async () => {
    const gif = await create(PRODUCT, [{ buffer: Buffer.from('GIF89a......'), name: 'anim.gif', type: 'image/gif' }]);
    assert.equal(gif.status, 415);
    assert.equal(gif.body.code, 'UNSUPPORTED_IMAGE_TYPE');

    // Claims to be a PNG, but isn't one.
    const fake = await create(PRODUCT, [{ buffer: Buffer.from('<script>alert(1)</script>'), name: 'evil.png', type: 'image/png' }]);
    assert.equal(fake.status, 415);
    assert.match(fake.body.message, /isn’t a JPG, PNG or WEBP image/);

    const svg = await create(PRODUCT, [{ buffer: Buffer.from('<svg/>'), name: 'x.svg', type: 'image/svg+xml' }]);
    assert.equal(svg.status, 415);
    assert.equal(cloud.uploads, 0);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('refuses a damaged photo, wherever photos are stored', async () => {
    const whole = await jpeg(400, 300);
    const broken: Photo[] = [
      // Half-downloaded, and a file with nothing behind the PNG header.
      { buffer: whole.subarray(0, whole.length / 2), name: 'half.jpg', type: 'image/jpeg' },
      { buffer: Buffer.concat([png().subarray(0, 33), Buffer.from('<script>alert(1)</script>')]), name: 'header.png', type: 'image/png' },
    ];
    for (const provider of ['cloudinary', 'local']) {
      process.env.IMAGE_STORAGE_PROVIDER = provider;
      for (const bad of broken) {
        const res = await create(PRODUCT, [photo(1), bad]);
        assert.equal(res.status, 400, `${provider} ${bad.name}`);
        assert.equal(res.body.code, 'BROKEN_IMAGE');
        assert.ok(res.body.message.includes(bad.name), res.body.message);
      }
    }
    assert.equal(cloud.uploads, 0);
    assert.equal(localFiles().length, 0);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('a photo Cloudinary refuses as broken is not saved on the disk instead', async () => {
    cloud.refuses = true;
    const res = await create(PRODUCT, [photo(1)]);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'BROKEN_IMAGE');
    assert.equal(localFiles().length, 0);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('a photo saved on the server is upright, at most 1600px, and says nothing about where it was taken', async () => {
    process.env.IMAGE_STORAGE_PROVIDER = 'local';
    // Taken with the phone on its side (orientation 6), with a GPS position.
    const phone = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#336699' } })
      .withExif({ IFD0: { Model: 'Phone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 48/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 50 })
      .toBuffer();
    const sent = await sharp(phone).metadata();
    assert.ok(sent.exif && sent.orientation === 6);
    const res = await create(PRODUCT, [{ buffer: phone, name: 'phone.jpg', type: 'image/jpeg' }]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const file = await request(app).get(res.body.data.product.images[0].secure_url);
    const saved = await sharp(file.body).metadata();
    assert.deepEqual([saved.format, saved.width, saved.height, saved.exif, saved.orientation], ['webp', 800, 1600, undefined, undefined]);
  });

  it('4. rejects a photo over the size limit', async () => {
    const res = await create(PRODUCT, [{ buffer: png(100, 100, 60 * 1024), name: 'huge.png', type: 'image/png' }]);
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'IMAGE_TOO_LARGE');
    assert.equal(cloud.uploads, 0);
  });

  it('5. rejects more photos than allowed', async () => {
    const res = await create(PRODUCT, Array.from({ length: 6 }, (_, i) => photo(i)));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'TOO_MANY_IMAGES');
    assert.equal(cloud.uploads, 0);
  });

  it('rejects the same photo selected twice', async () => {
    const res = await create(PRODUCT, [photo(1), photo(1, 'copy.png')]);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'DUPLICATE_IMAGE');
  });

  it('checks the product fields before uploading anything', async () => {
    const res = await create({ ...PRODUCT, discountPrice: 1600, stock: -1, category: 'nope', description: '' }, [photo(1)]);
    assert.equal(res.status, 400);
    assert.equal(res.body.errors.discountPrice, 'Discount price must be lower than the regular price');
    assert.ok(res.body.errors.stock);
    assert.ok(res.body.errors.category);
    assert.ok(res.body.errors.description);
    assert.equal(cloud.uploads, 0);
  });

  it('7. falls back to the local disk when Cloudinary fails, and says so', async () => {
    cloud.down = true;
    const res = await create(PRODUCT, [photo(1), photo(2)]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data.product as ProductJson;
    assert.ok(p.images.every((i) => i.provider === 'local'));
    assert.match(res.body.storage.warning, /Cloudinary was unavailable, so 2 photos were saved on the server/);
    assert.equal(localFiles().length, 2);
    // The temporary upload folder is empty (memory storage writes none).
    assert.match(p.images[0].secure_url, /^\/api\/uploads\/products\/[0-9a-f-]{36}\.webp$/);

    // Served by the API, as an image.
    const file = await request(app).get(p.images[0].secure_url);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'image/webp');
    assert.equal(file.headers['x-content-type-options'], 'nosniff');
  });

  it('falls back to the local disk when Cloudinary is not configured', async () => {
    cloud.configured = false;
    const res = await create(PRODUCT, [photo(1)]);
    assert.equal(res.status, 201);
    assert.equal(res.body.data.product.images[0].provider, 'local');
  });

  it('IMAGE_STORAGE_PROVIDER=local stores through Multer disk storage and leaves no temp files', async () => {
    process.env.IMAGE_STORAGE_PROVIDER = 'local';
    const res = await create(PRODUCT, [photo(1), photo(2)]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(res.body.data.product.images.every((i: ImageJson) => i.provider === 'local'));
    assert.equal(res.body.storage, undefined);
    assert.equal(localFiles().length, 2);
    assert.deepEqual(fs.readdirSync(path.join(UPLOAD_DIR, '.incoming')), []);
    assert.equal(cloud.uploads, 0);
  });

  it('8. fails cleanly when Cloudinary and the local disk both fail', async () => {
    cloud.down = true;
    // A file where the folder should be: the disk write fails.
    const blocker = path.join(TMP, 'not-a-folder');
    fs.writeFileSync(blocker, 'x');
    process.env.LOCAL_UPLOAD_DIR = path.join(blocker, 'products');
    const res = await create(PRODUCT, [photo(1), photo(2)]);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'STORAGE_UNAVAILABLE');
    assert.match(res.body.message, /Cloudinary and the server’s disk both failed/);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('with the fallback turned off, a Cloudinary failure is an error', async () => {
    cloud.down = true;
    process.env.ENABLE_LOCAL_FALLBACK = 'false';
    const res = await create(PRODUCT, [photo(1)]);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'IMAGE_UPLOAD_FAILED');
    assert.equal(localFiles().length, 0);
  });

  it('21. a partial upload failure removes the photos that did upload', async () => {
    process.env.ENABLE_LOCAL_FALLBACK = 'false';
    cloud.failAfter = 2;
    const res = await create(PRODUCT, [photo(1), photo(2), photo(3), photo(4)]);
    assert.equal(res.status, 502);
    assert.match(res.body.message, /2 of 4 photos had uploaded; they were removed/);
    assert.equal(cloud.destroyed.length, 2);
    assert.equal(cloud.stored.size, 0);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('removes the new uploads if the product cannot be saved', async () => {
    mock.method(Product.prototype, 'save', async () => {
      throw new Error('Database unavailable');
    });
    const res = await create(PRODUCT, [photo(1), photo(2)]);
    assert.equal(res.status, 500);
    assert.equal(cloud.uploads, 2);
    assert.equal(cloud.stored.size, 0);
  });

  it('19. refuses a SKU another product already has', async () => {
    assert.equal((await create({ ...PRODUCT, sku: 'TEE-1' }, [photo(1)])).status, 201);
    const res = await create({ ...PRODUCT, title: 'Second tee', sku: 'tee-1' }, [photo(2)]);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'DUPLICATE_SKU');
    assert.ok(res.body.errors.sku);
    // Refused before any upload.
    assert.equal(cloud.uploads, 1);
  });

  it('16. a customer cannot add a product', async () => {
    const res = await create(PRODUCT, [photo(1)], customerToken);
    assert.equal(res.status, 403);
    const anonymous = await request(app).post('/api/v1/products').field('data', JSON.stringify(PRODUCT));
    assert.equal(anonymous.status, 401);
    assert.equal(cloud.uploads, 0);
    assert.equal(await Product.countDocuments(), 0);
  });

  it('sellers keep their photo-link form, but cannot upload files', async () => {
    const files = await create(PRODUCT, [photo(1)], sellerToken);
    assert.equal(files.status, 403);
    assert.match(files.body.message, /Only admins can upload/);

    await Brand.create({ name: 'Sound', nameKey: 'sound', slug: 'sound' }); // sellers choose from the brand list
    const earbuds = { title: 'Seller earbuds', brand: 'Sound', category: 'audio', price: 999, stock: 3, image: 'https://example.com/e.jpg' };
    const sellerSends = (data: object) => request(app).post('/api/v1/products').set('Authorization', `Bearer ${sellerToken}`).send(data);
    // Admin-only fields are refused for sellers.
    const promoted = await sellerSends({ ...earbuds, isFeatured: true, costPrice: 1 });
    assert.equal(promoted.status, 400);
    assert.deepEqual(Object.keys(promoted.body.errors), ['isFeatured', 'costPrice']);

    const link = await sellerSends(earbuds);
    assert.equal(link.status, 201, JSON.stringify(link.body));
    assert.equal(link.body.product.image, 'https://example.com/e.jpg');
    assert.equal(link.body.product.images[0].provider, 'external');
    assert.equal(link.body.product.isFeatured, false);
    assert.equal(link.body.product.costPrice, undefined);
  });
});

// ---------- Editing ----------

describe('PUT /api/v1/products/:id', () => {
  it('9. edits the details and keeps the photos untouched', async () => {
    const p = await productWithPhotos(2);
    const res = await update(p.id, { title: 'Premium Tee v2', regularPrice: 1400, discountPrice: '', stock: 0, status: 'archived', tags: 'cotton, basics' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const q = res.body.data.product as ProductJson;
    assert.equal(q.title, 'Premium Tee v2');
    assert.equal(q.price, 1400);
    assert.equal(q.oldPrice, undefined);
    assert.equal(q.discountPrice, null);
    assert.equal(q.stockStatus, 'out_of_stock');
    assert.equal(q.status, 'archived');
    assert.deepEqual(q.tags, ['cotton', 'basics']);
    // Photos (and their ids) as before; the slug never changes.
    assert.deepEqual(q.images.map((i) => i.id), p.images.map((i) => i.id));
    assert.equal(q.slug, p.slug);
    assert.equal(cloud.uploads, 2);
    assert.equal(cloud.destroyed.length, 0);
  });

  it('one of the two prices alone: the other stays as it was', async () => {
    const pays = async (prices: Record<string, unknown>, change: Record<string, unknown>) => {
      const p = await productWithPhotos(1, prices);
      const res = await update(p.id, change);
      const saved = (await Product.findById(p.id).lean())!;
      return [res.status, saved.price, saved.oldPrice ?? null];
    };
    const sale = { regularPrice: 1000, discountPrice: 800 };
    assert.deepEqual(await pays(sale, { discountPrice: null }), [200, 1000, null], 'back to the regular price');
    assert.deepEqual(await pays(sale, { regularPrice: 1200 }), [200, 800, 1200], 'the discount stays');
    assert.deepEqual(await pays(sale, { discountPrice: 700 }), [200, 700, 1000]);
    assert.deepEqual(await pays(sale, { regularPrice: 700 }), [400, 800, 1000], 'not below the discount price');
    assert.deepEqual(await pays({ regularPrice: 1000, discountPrice: null }, { discountPrice: 800 }), [200, 800, 1000], 'the regular price is kept');
    assert.deepEqual(await pays({ regularPrice: 1000, discountPrice: null }, { regularPrice: 1200 }), [200, 1200, null]);
    const alone = await create({ ...PRODUCT, regularPrice: undefined, discountPrice: 800 }, [photo(1)]);
    assert.equal(alone.status, 400);
    assert.ok(alone.body.errors.regularPrice);
  });

  it('an edit without the stock keeps what is left after sales meanwhile', async () => {
    const p = await productWithPhotos(1, { stock: 10 });
    await Product.updateOne({ _id: p.id }, { $inc: { stock: -3 } });
    assert.equal((await update(p.id, { title: 'Only a new name' })).status, 200);
    assert.equal((await Product.findById(p.id))!.stock, 7);
  });

  it('the discount is never 100% for something with a price, and highlights don’t repeat', async () => {
    const p = await productWithPhotos(1, { regularPrice: 1000, discountPrice: 1, highlights: ['Soft', 'soft ', 'Warm', 'Soft'] });
    assert.equal(p.discount, 99);
    assert.deepEqual(p.highlights, ['Soft', 'Warm']);
  });

  it('10. adds new photos after the existing ones', async () => {
    const p = await productWithPhotos(2);
    const res = await update(p.id, {}, [photo(7), photo(8)]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const q = res.body.data.product as ProductJson;
    assert.equal(q.images.length, 4);
    assert.deepEqual(q.images.slice(0, 2).map((i) => i.id), p.images.map((i) => i.id));
    assert.ok(q.images[0].isPrimary);
  });

  it('11. removes a photo from the product and then from Cloudinary', async () => {
    const p = await productWithPhotos(3);
    const [a, b, c] = p.images;
    const res = await update(p.id, { imageLayout: [{ id: a.id }, { id: c.id }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.product.images.map((i: ImageJson) => i.id), [a.id, c.id]);
    assert.deepEqual(cloud.destroyed, [b.public_id]);
  });

  it('12. replaces a photo in place', async () => {
    const p = await productWithPhotos(2);
    const [a, b] = p.images;
    const res = await update(p.id, { imageLayout: [{ file: 0, primary: true }, { id: b.id }] }, [photo(9)]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const q = res.body.data.product as ProductJson;
    assert.equal(q.images.length, 2);
    assert.notEqual(q.images[0].id, a.id);
    assert.equal(q.images[1].id, b.id);
    assert.ok(q.images[0].isPrimary);
    assert.equal(q.image, q.images[0].secure_url);
    assert.deepEqual(cloud.destroyed, [a.public_id]);
  });

  it('13. changes the primary photo', async () => {
    const p = await productWithPhotos(3);
    const layout = p.images.map((i, n) => ({ id: i.id, primary: n === 2 }));
    const res = await update(p.id, { imageLayout: layout });
    const q = res.body.data.product as ProductJson;
    assert.deepEqual(q.images.map((i) => i.isPrimary), [false, false, true]);
    assert.equal(q.image, p.images[2].secure_url);
    assert.equal(cloud.destroyed.length, 0);
  });

  it('14. reorders the photos', async () => {
    const p = await productWithPhotos(3);
    const [a, b, c] = p.images;
    const res = await update(p.id, { imageLayout: [{ id: c.id }, { id: a.id, primary: true }, { id: b.id }] });
    const q = res.body.data.product as ProductJson;
    assert.deepEqual(q.images.map((i) => i.id), [c.id, a.id, b.id]);
    assert.deepEqual(q.images.map((i) => i.order), [0, 1, 2]);
    assert.equal(q.image, a.secure_url);
    // Saved that way too.
    const stored = await Product.findById(p.id).lean();
    assert.deepEqual(stored?.images.map((i) => String(i._id)), [c.id, a.id, b.id]);
  });

  it('rejects a photo layout that points to unknown photos or leaves a new file out', async () => {
    const p = await productWithPhotos(1);
    const unknown = await update(p.id, { imageLayout: [{ id: new mongoose.Types.ObjectId().toString() }] });
    assert.equal(unknown.status, 400);
    assert.match(unknown.body.errors.images, /no longer exists/);
    const orphan = await update(p.id, { imageLayout: [{ id: p.images[0].id }] }, [photo(5)]);
    assert.equal(orphan.status, 400);
    const tooMany = await update(p.id, {}, [photo(11), photo(12), photo(13), photo(14), photo(15)]);
    assert.equal(tooMany.status, 400);
    assert.equal(cloud.uploads, 1);
  });

  it('an active product must keep at least one photo', async () => {
    const p = await productWithPhotos(1);
    const res = await update(p.id, { imageLayout: [] });
    assert.equal(res.status, 400);
    assert.match(res.body.errors.images, /Keep at least one photo/);
    const draft = await update(p.id, { imageLayout: [], status: 'draft' });
    assert.equal(draft.status, 200);
    assert.equal(draft.body.data.product.image, undefined);
    assert.equal(cloud.destroyed.length, 1);
  });

  it('20 + 22. when saving fails, the new uploads are removed and the old photos stay', async () => {
    const p = await productWithPhotos(2);
    const [a, b] = p.images;
    mock.method(Product.prototype, 'save', async () => {
      throw new Error('Database unavailable');
    });
    const res = await update(p.id, { title: 'Will not save', imageLayout: [{ file: 0 }, { id: b.id }] }, [photo(30)]);
    mock.restoreAll();
    assert.equal(res.status, 500);
    // The new photo was uploaded, then removed again; the old ones were never touched.
    assert.equal(cloud.uploads, 3);
    assert.equal(cloud.destroyed.length, 1);
    assert.ok(cloud.stored.has(a.public_id) && cloud.stored.has(b.public_id));
    const stored = await Product.findById(p.id).lean();
    assert.equal(stored?.title, PRODUCT.title);
    assert.deepEqual(stored?.images.map((i) => i.public_id), [a.public_id, b.public_id]);
  });

  it('two admins saving at once: the second save is refused, its uploads removed', async () => {
    const p = await productWithPhotos(1);
    const original = Product.prototype.save;
    let raced = false;
    mock.method(Product.prototype, 'save', async function (this: InstanceType<typeof Product>, ...args: unknown[]) {
      if (!raced) {
        raced = true;
        await Product.updateOne({ _id: p.id }, { $set: { title: 'Saved by someone else' }, $inc: { __v: 1 } });
      }
      return original.apply(this, args as []);
    });
    const res = await update(p.id, { title: 'Mine' }, [photo(40)]);
    mock.restoreAll();
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'EDIT_CONFLICT');
    assert.equal(cloud.stored.size, 1);
  });

  it('17. a customer cannot edit a product', async () => {
    const p = await productWithPhotos(1);
    const res = await update(p.id, { title: 'Hacked' }, [], customerToken);
    assert.equal(res.status, 403);
    const json = await request(app).put(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${customerToken}`).send({ title: 'Hacked' });
    assert.equal(json.status, 403);
    assert.equal((await Product.findById(p.id).lean())?.title, PRODUCT.title);
  });

  it('a seller can restock a product whose photo an admin uploaded to the server', async () => {
    process.env.IMAGE_STORAGE_PROVIDER = 'local';
    const [p, other] = [await productWithPhotos(1), (await create({ ...PRODUCT, title: 'Other tee' }, [photo(9)])).body.product as ProductJson];
    const seller = await User.findOne({ role: 'seller' });
    await Product.updateOne({ _id: p.id }, { $set: { seller: seller!._id } });
    const image = p.images[0].secure_url;
    const save = (data: object) => request(app).put(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${sellerToken}`).send(data);
    const res = await save({ image, stock: 77 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.product.stock, res.body.product.image, res.body.product.images.length], [77, image, 1]);
    // Only the one it has: not another product's, nor any other address on this server.
    for (const bad of [other.images[0].secure_url, '/api/uploads/products/../../users', '/api/users', 'javascript:alert(1)']) {
      const refused = await save({ image: bad });
      assert.equal(refused.status, 400, bad);
      assert.deepEqual(refused.body.errors, { image: 'Enter an image link starting with https://' });
    }
    assert.equal(localFiles().length, 2);
  });

  it('the seller’s Hidden filter lists everything customers can’t open', async () => {
    const seller = await User.findOne({ role: 'seller' });
    const add = (title: string, extra: object) =>
      Product.create({ title, brand: 'X', category: 'audio', price: 100, stock: 9, image: 'https://example.com/p.jpg', seller: seller!._id, ...extra });
    await add('On sale', {});
    await add('Draft', { status: 'draft' });
    await add('Archived', { status: 'archived' });
    await add('Closed', { isActive: false });
    await add('Held', { moderation: { status: 'rejected' } });
    const list = async (query: string) => (await request(app).get(`/api/v1/seller/products${query}`).set('Authorization', `Bearer ${sellerToken}`)).body.products as { title: string; status: string }[];
    assert.deepEqual((await list('?stock=hidden')).map((p) => p.title).sort(), ['Archived', 'Closed', 'Draft', 'Held']);
    assert.deepEqual((await list('?stock=hidden&search=arch')).map((p) => [p.title, p.status]), [['Archived', 'archived']]);
    assert.equal((await list('')).length, 5);
  });

  it('a seller cannot edit an admin’s product', async () => {
    const p = await productWithPhotos(1);
    const res = await request(app).put(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${sellerToken}`).send({ title: 'Mine now' });
    assert.equal(res.status, 404);
  });

  it('18. answers invalid and unknown product ids', async () => {
    const bad = await update('not-an-id', { title: 'x' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'INVALID_PRODUCT_ID');
    const missing = await update(new mongoose.Types.ObjectId().toString(), { title: 'Nothing here' });
    assert.equal(missing.status, 404);
    const del = await request(app).delete('/api/v1/products/123').set('Authorization', `Bearer ${adminToken}`);
    assert.equal(del.status, 400);
    const admin = await request(app).get('/api/v1/admin/products/zzz').set('Authorization', `Bearer ${adminToken}`);
    assert.equal(admin.status, 400);
  });

  it('19. refuses to change the SKU to one in use', async () => {
    await create({ ...PRODUCT, sku: 'TAKEN-1' }, [photo(1)]);
    const p = await productWithPhotos(1, { title: 'Other' });
    const res = await update(p.id, { sku: 'taken-1' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'DUPLICATE_SKU');
  });

  it('updates a product made before multi-photo support', async () => {
    const [old] = await Product.collection.insertMany([
      { title: 'Old phone', brand: 'X', category: 'audio', price: 100, stock: 1, image: 'https://example.com/old.jpg', isActive: true },
    ]).then((r) => Object.values(r.insertedIds));
    const fetched = await request(app).get(`/api/v1/admin/products/${old}`).set('Authorization', `Bearer ${adminToken}`);
    assert.equal(fetched.body.product.images[0].id, 'legacy');
    const res = await update(String(old), { imageLayout: [{ id: 'legacy' }, { file: 0, primary: true }] }, [photo(60)]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const q = res.body.data.product as ProductJson;
    assert.deepEqual(q.images.map((i) => i.provider), ['external', 'cloudinary']);
    assert.equal(q.image, q.images[1].secure_url);
  });
});

// ---------- Deleting ----------

describe('DELETE /api/v1/products/:id', () => {
  it('15. deletes the product and its photos, but keeps photos another product still uses', async () => {
    const p = await productWithPhotos(2);
    const [a, b] = p.images;
    // Another product shows photo b too.
    await Product.collection.insertOne({
      title: 'Bundle',
      brand: 'X',
      category: 'fashion',
      price: 10,
      stock: 1,
      image: b.secure_url,
      images: [{ ...b, _id: new mongoose.Types.ObjectId(), isPrimary: true, order: 0 }],
    });
    const res = await request(app).delete(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${adminToken}`);
    assert.equal(res.status, 200);
    assert.equal(await Product.exists({ _id: p.id }), null);
    assert.deepEqual(cloud.destroyed, [a.public_id]);
  });

  it('deletes local photos from the disk', async () => {
    process.env.IMAGE_STORAGE_PROVIDER = 'local';
    const p = await productWithPhotos(2);
    assert.equal(localFiles().length, 2);
    await request(app).delete(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(localFiles().length, 0);
  });

  it('a customer cannot delete a product', async () => {
    const p = await productWithPhotos(1);
    const res = await request(app).delete(`/api/v1/products/${p.id}`).set('Authorization', `Bearer ${customerToken}`);
    assert.equal(res.status, 403);
    assert.equal(cloud.destroyed.length, 0);
  });
});

// ---------- Admin list & local files ----------

describe('admin product list and local photo files', () => {
  it('lists every product with status counts, search and cost price, for admins only', async () => {
    await productWithPhotos(1, { sku: 'A-1' });
    await create({ ...PRODUCT, title: 'Draft hoodie', status: 'draft' });
    await productWithPhotos(1, { title: 'Old jacket', status: 'archived' });

    const list = await request(app).get('/api/v1/admin/products').set('Authorization', `Bearer ${adminToken}`);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.counts, { all: 3, active: 1, draft: 1, archived: 1 });
    assert.equal(list.body.products[0].costPrice, 600);

    const drafts = await request(app).get('/api/v1/admin/products?status=draft').set('Authorization', `Bearer ${adminToken}`);
    assert.deepEqual(drafts.body.products.map((p: ProductJson) => p.title), ['Draft hoodie']);
    const bySku = await request(app).get('/api/v1/admin/products?search=a-1').set('Authorization', `Bearer ${adminToken}`);
    assert.equal(bySku.body.total, 1);

    const shop = await request(app).get('/api/v1/products');
    assert.equal(shop.body.total, 1);

    const denied = await request(app).get('/api/v1/admin/products').set('Authorization', `Bearer ${customerToken}`);
    assert.equal(denied.status, 403);
  });

  it('tells the admin form the photo limits, without any secret', async () => {
    const res = await request(app).get('/api/v1/admin/product-settings').set('Authorization', `Bearer ${adminToken}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.images, { maxImages: 5, maxBytes: Math.round(0.05 * 1024 * 1024), types: ['image/jpeg', 'image/png', 'image/webp'], storage: 'cloudinary' });
    assert.ok(!JSON.stringify(res.body).toLowerCase().includes('secret'));
    const denied = await request(app).get('/api/v1/admin/product-settings').set('Authorization', `Bearer ${customerToken}`);
    assert.equal(denied.status, 403);
  });

  it('serves only file names the app generated (no path traversal)', async () => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(TMP, 'secret.txt'), 'secret');
    for (const url of [
      '/api/uploads/products/../secret.txt',
      '/api/uploads/products/..%2Fsecret.txt',
      '/api/uploads/products/%2e%2e/secret.txt',
      '/api/uploads/products/.incoming',
      '/api/uploads/products/whatever.png',
    ]) {
      const res = await request(app).get(url);
      assert.equal(res.status, 404, url);
      assert.ok(!String(res.text).includes('secret'), url);
    }
  });
});
