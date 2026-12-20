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
const { shareImage } = await import('../src/utils/shareImage.ts');

const PHOTO = 'https://example.com/p.jpg';

const add = (extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Galaxy S25', brand: 'Samsung', category: 'phones', price: 125000, stock: 5, image: PHOTO, description: 'A fast phone.', ...extra });

const unescape = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!);

/** Every meta tag of the page, as a robot reads them. */
const preview = async (id: unknown, host = 'api.example.com') => {
  const res = await request(app).get(`/api/products/${String(id)}/link-preview`).set('Host', host);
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

describe('GET /api/products/:id/link-preview', () => {
  it('has the Open Graph and X card tags of the product', async () => {
    const product = await add();
    const { res, tags } = await preview(product.id);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(tags['og:title'], 'Galaxy S25');
    assert.equal(tags['og:description'], '৳1,25,000 · A fast phone.');
    assert.equal(tags['og:url'], `${SITE}/product/${product.id}`);
    assert.equal(tags['og:image'], PHOTO);
    assert.equal(tags['og:type'], 'product');
    assert.deepEqual([tags['product:price:amount'], tags['product:price:currency'], tags['product:availability']], ['125000', 'BDT', 'in stock']);
    assert.equal(tags['twitter:card'], 'summary_large_image');
    assert.deepEqual([tags['twitter:title'], tags['twitter:description'], tags['twitter:image']], [tags['og:title'], tags['og:description'], PHOTO]);
  });

  it('prefers the short description, and shortens long ones between words', async () => {
    const short = await add({ shortDescription: 'Short one.' });
    assert.equal((await preview(short.id)).tags['og:description'], '৳1,25,000 · Short one.');
    const long = await add({ description: 'word '.repeat(100) });
    const text = (await preview(long.id)).tags['og:description'];
    assert.ok(text.length <= 200 && text.endsWith('word…'), text);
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
