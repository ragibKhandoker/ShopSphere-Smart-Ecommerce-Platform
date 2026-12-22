// The page social networks read when a product link is shared (docs/PRODUCT_SHARING.md): its Open Graph and X card
// tags, the picture, and which products have one.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const SITE = 'https://shop.example.com';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  CLIENT_URL: `${SITE}/,https://second.example.com`,
});

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { addMissingSlugs } = await import('../src/services/productSlugs.ts');
const { shareImage } = await import('../src/utils/shareImage.ts');

const PHOTO = 'https://example.com/p.jpg';

const add = (extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Galaxy S25', brand: 'Samsung', category: 'phones', price: 125000, stock: 5, image: PHOTO, description: 'A fast phone.', ...extra });

const unescape = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!);

/** Every meta tag of the page, as a robot reads them. */
const preview = async (id: unknown, host = 'api.example.com') => {
  const res = await request(app).get(`/api/v1/products/${String(id)}/link-preview`).set('Host', host);
  const tags = Object.fromEntries([...res.text.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map(([, key, value]) => [key, unescape(value)]));
  return { res, tags };
};

let mongo: MongoMemoryServer;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Category.create({ name: 'Phones', slug: 'phones', image: PHOTO });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Product.deleteMany({});
});

describe('GET /api/v1/products/:id/link-preview', () => {
  it('has the Open Graph and X card tags of the product', async () => {
    const product = await add();
    const { res, tags } = await preview(product.id);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(tags['og:title'], 'Galaxy S25');
    assert.equal(tags['og:description'], 'Galaxy S25 | Price: ৳1,25,000. A fast phone. Shop now at ShopSphere!');
    assert.equal(tags['og:url'], `${SITE}/product/galaxy-s25`);
    assert.equal(tags['og:image'], PHOTO);
    assert.equal(tags['og:type'], 'product');
    assert.deepEqual([tags['product:price:amount'], tags['product:price:currency'], tags['product:availability']], ['125000', 'BDT', 'in stock']);
    assert.deepEqual([tags['og:price:amount'], tags['og:price:currency'], tags['og:site_name']], ['125000', 'BDT', 'ShopSphere']);
    assert.deepEqual([tags['og:image:secure_url'], tags['og:image:alt'], tags['twitter:image:alt']], [PHOTO, 'Galaxy S25', 'Galaxy S25']);
    assert.equal(tags['product:original_price:amount'], undefined);
    assert.equal(tags['twitter:card'], 'summary_large_image');
    assert.deepEqual([tags['twitter:title'], tags['twitter:description'], tags['twitter:image']], [tags['og:title'], tags['og:description'], PHOTO]);
  });

  it('prefers the short description, and shortens long ones between words', async () => {
    const short = await add({ shortDescription: 'Short one.' });
    assert.match((await preview(short.id)).tags['og:description'], /৳1,25,000\. Short one\. Shop now/);
    const long = await add({ description: 'word '.repeat(100) });
    const text = (await preview(long.id)).tags['og:description'];
    assert.ok(text.length <= 200 && text.endsWith('word… Shop now at ShopSphere!'), text);
  });

  it('shows the sale price first, with the regular price', async () => {
    const { tags } = await preview((await add({ price: 150000, oldPrice: 165000 })).id);
    assert.match(tags['og:description'], /^Galaxy S25 - Now ৳1,50,000 \(Previously ৳1,65,000\)\./);
    assert.deepEqual([tags['og:price:amount'], tags['product:original_price:amount']], ['150000', '165000']);
  });

  it('says when a product is sold out, and keeps its name and photo', async () => {
    const { tags } = await preview((await add({ stock: 0 })).id);
    assert.match(tags['og:description'], /Currently out of stock\..*Discover more at ShopSphere!$/);
    assert.deepEqual([tags['og:title'], tags['og:image'], tags['product:availability']], ['Galaxy S25', PHOTO, 'out of stock']);
    assert.match((await preview((await add({ availability: 'coming_soon' })).id)).tags['og:description'], /Coming soon\./);
  });

  it('makes a description for a product without one, and drops HTML from others', async () => {
    const none = await preview((await add({ description: '' })).id);
    assert.equal(none.tags['og:description'], 'Galaxy S25 | Price: ৳1,25,000. Discover product details and order online. Shop now at ShopSphere!');
    const html = await preview((await add({ description: '<style>p{color:red}</style><p>Fast&nbsp;&amp; <b>light</b>, under <5 kg</p>' })).id);
    assert.match(html.tags['og:description'], /৳1,25,000\. Fast & light , under <5 kg Shop now/);
  });

  it('opens by slug as well as by id, like the product itself', async () => {
    const product = await add();
    assert.equal((await preview('galaxy-s25')).tags['og:title'], 'Galaxy S25');
    assert.equal((await preview('GALAXY-S25')).res.status, 200);
    const page = await request(app).get('/api/v1/products/galaxy-s25');
    assert.deepEqual([page.status, page.body.id], [200, product.id]);
    await add({ title: 'Hidden', status: 'draft' });
    for (const ref of ['hidden', 'unknown-phone', 'a--b', '-x', 'a'.repeat(121), '%7B%22$ne%22:1%7D']) {
      assert.equal((await preview(ref)).res.status, 404, ref);
      assert.equal((await request(app).get(`/api/v1/products/${ref}`)).status, 404, ref);
    }
    assert.notEqual((await add({ title: 'Brands' })).slug, 'brands');
  });

  it('shares a product without a slug by id, until addMissingSlugs gives it one', async () => {
    const [kept, a, b] = [await add({ title: 'Kept' }), await add({ title: 'Old Phone' }), await add({ title: 'Old Phone' })];
    await Product.collection.updateMany({ _id: { $in: [a._id, b._id] } }, { $unset: { slug: '' } });
    assert.equal((await preview(a.id)).tags['og:url'], `${SITE}/product/${a.id}`);
    assert.equal(await addMissingSlugs(), 2);
    assert.equal(await addMissingSlugs(), 0);
    const now = await Product.find({ _id: { $in: [kept._id, a._id, b._id] } }).sort({ _id: 1 });
    assert.deepEqual([now[0].slug, now[1].slug], ['kept', 'old-phone']);
    assert.match(String(now[2].slug), /^old-phone-[a-f0-9]{6}$/);
    assert.equal(Number(now[1].updatedAt), Number(a.updatedAt));
    assert.equal((await preview(a.id)).tags['og:url'], `${SITE}/product/old-phone`);
  });

  it('has a changed name, price and photo at once, at the same address', async () => {
    const product = await add();
    await preview(product.slug);
    product.set({ title: 'Galaxy S25 Ultra', price: 99000, image: 'https://example.com/new.jpg' });
    await product.save();
    const { res, tags } = await preview(product.slug);
    assert.deepEqual([tags['og:title'], tags['og:price:amount'], tags['og:image']], ['Galaxy S25 Ultra', '99000', 'https://example.com/new.jpg']);
    assert.match(tags['og:description'], /^Galaxy S25 Ultra \| Price: ৳99,000\./);
    assert.equal(tags['og:url'], `${SITE}/product/galaxy-s25`);
    assert.equal(res.headers['cache-control'], 'no-cache');
  });

  it('puts no HTML of the product in the page', async () => {
    const title = '"><script>alert(1)</script> & Co';
    const product = await add({ title, description: '<img src=x onerror=alert(1)>' });
    const { res, tags } = await preview(product.id);
    assert.doesNotMatch(res.text, /<script|<img/);
    assert.equal(tags['og:title'], title);
  });

  it('gives photos on this server a full address, and products without a photo the shop’s picture', async () => {
    const local = await add({ image: '/api/uploads/products/a.webp' });
    assert.equal((await preview(local.id)).tags['og:image'], 'http://api.example.com/api/uploads/products/a.webp');
    const none = await add();
    await Product.collection.updateOne({ _id: none._id }, { $unset: { image: '', images: '' } });
    assert.equal((await preview(none.id)).tags['og:image'], `${SITE}/share-default.png`);
  });

  it('works for unlisted products, not for drafts, hidden or unknown ones', async () => {
    assert.equal((await preview((await add({ visibility: 'unlisted' })).id)).res.status, 200);
    for (const extra of [{ status: 'draft' }, { status: 'archived' }, { isActive: false }]) {
      const { res, tags } = await preview((await add({ ...extra, title: 'Secret' })).id);
      assert.equal(res.status, 404);
      assert.doesNotMatch(res.text, /Secret/);
      assert.equal(tags.robots, 'noindex');
    }
    assert.equal((await preview(new mongoose.Types.ObjectId())).res.status, 404);
    assert.equal((await preview('not-an-id')).res.status, 404);
  });

  it('never contains the cost price', async () => {
    const product = await add({ costPrice: 98765 });
    assert.doesNotMatch((await preview(product.id)).res.text, /98765/);
  });
});

describe('shareImage', () => {
  it('asks Cloudinary and Unsplash for a 1200 × 630 JPG', () => {
    const cloudinary = shareImage('https://res.cloudinary.com/demo/image/upload/v1/products/a.webp', 'https://api.example.com');
    assert.deepEqual(cloudinary, {
      url: 'https://res.cloudinary.com/demo/image/upload/c_pad,b_white,w_1200,h_630,f_jpg,q_auto/v1/products/a.webp',
      width: 1200,
      height: 630,
    });
    const unsplash = new URL(shareImage('https://images.unsplash.com/photo-1?auto=format&w=600&h=600', 'https://api.example.com')!.url);
    assert.deepEqual([unsplash.searchParams.get('w'), unsplash.searchParams.get('h'), unsplash.searchParams.get('fm')], ['1200', '630', 'jpg']);
  });

  it('refuses what isn’t a picture’s address', () => {
    for (const image of [undefined, '', 'data:image/png;base64,AAAA', 'javascript:alert(1)']) assert.equal(shareImage(image, 'https://api.example.com'), null);
  });
});
