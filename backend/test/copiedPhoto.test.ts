// Copied-photo detection (docs/COPIED_PHOTOS.md).
//
//   npm test
//
// A real image dataset is generated with Sharp (product-like scenes, then resized, recompressed, brightened, cropped,
// converted, EXIF-rotated, plus unrelated, corrupt and oversized files). The hashing engine is checked directly; the
// rest runs end to end against an in-memory MongoDB through the real API: sellers list products, the moderation worker
// compares photos, admins decide. Photo links are never downloaded: setPhotoLoader serves them from memory.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import sharp from 'sharp';
import request from 'supertest';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-photos-'));

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
delete process.env.OPENAI_API_KEY; // no AI provider: only the rules and the photo hashes decide
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.ASSISTANT_EVALUATION_WORKER = 'off';
process.env.LISTING_MODERATION_WORKER = 'off'; // driven by hand with processModerationJobs()
process.env.LISTING_MODERATION_RATE_LIMIT = '10000';
process.env.LISTING_MODERATION_SELLER_RATE_LIMIT = '10000';
process.env.PRODUCT_WRITE_RATE_LIMIT = '10000';
process.env.IMAGE_HASH_CHECK_RATE_LIMIT = '10000';
process.env.LOGIN_RATE_LIMIT = '10000';
process.env.IMAGE_STORAGE_PROVIDER = 'local';
process.env.LOCAL_UPLOAD_DIR = path.join(TMP, 'products');
delete process.env.IMAGE_HASHING_ENABLED;
delete process.env.IMAGE_HASH_ALGORITHM_VERSION;

mock.module(new URL('../src/services/semanticSearch/searchIndexes.ts', import.meta.url).href, {
  namedExports: {
    vectorIndexDefinition: () => ({}),
    textIndexDefinition: () => ({}),
    searchIndexStates: async () => ({ vector: 'missing', text: 'missing', problem: null }),
    forgetIndexStates: () => {},
    ensureSearchIndexes: async () => ({ vector: 'unchanged', text: 'unchanged' }),
  },
});

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: User } = await import('../src/models/User.js');
const { default: ListingModeration } = await import('../src/models/ListingModeration.ts');
const { default: ModerationAuditLog } = await import('../src/models/ModerationAuditLog.ts');
const { default: ModerationRule } = await import('../src/models/ModerationRule.ts');
const { default: ImageHash } = await import('../src/models/ImageHash.ts');
const { default: CopiedImageMatch } = await import('../src/models/CopiedImageMatch.ts');
const { default: ImageWhitelist } = await import('../src/models/ImageWhitelist.ts');
const { default: ImageHashMaintenance } = await import('../src/models/ImageHashMaintenance.ts');
const H = await import('../src/services/imageHashing/image-hashing.service.ts');
const { imageHashingConfig } = await import('../src/config/imageHashing.ts');
const { setPhotoLoader, ImageSourceError, isPublicAddress } = await import('../src/services/imageHashing/imageSource.ts');
const { clearWhitelistCache, processImageHashQueue } = await import('../src/services/imageHashing/copied-photo-detection.service.ts');
const { processModerationJobs, resetModerationWorker } = await import('../src/services/listingModeration/worker.ts');
const { resetRuleState } = await import('../src/services/listingModeration/rules.ts');
const { clearMedianCache } = await import('../src/services/listingModeration/context.ts');

// ---------- The dataset ----------

/** A product-like scene: white background, an object made of coloured shapes, a soft floor shadow. */
const scene = (seed: number) => {
  let r = seed;
  const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  const shapes = Array.from({ length: 14 }, () => {
    const x = 150 + rnd() * 500;
    const y = 150 + rnd() * 500;
    const s = 30 + rnd() * 160;
    const c = `rgb(${Math.floor(rnd() * 255)},${Math.floor(rnd() * 255)},${Math.floor(rnd() * 255)})`;
    return rnd() > 0.5
      ? `<circle cx="${x}" cy="${y}" r="${s / 2}" fill="${c}"/>`
      : `<rect x="${x}" y="${y}" width="${s}" height="${s * (0.4 + rnd())}" rx="12" fill="${c}" transform="rotate(${rnd() * 60 - 30} ${x} ${y})"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#fff"/><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#ddd"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect x="60" y="680" width="680" height="60" fill="url(#g)"/>${shapes}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
};

const D = {} as Record<
  'original' | 'resized' | 'compressed' | 'brighter' | 'cropped' | 'webp' | 'png' | 'exifRotated' | 'unrelatedA' | 'unrelatedB' | 'unrelatedC' | 'plain' | 'huge' | 'corrupt' | 'notImage',
  Buffer
>;

const buildDataset = async () => {
  D.original = await scene(7919);
  const { width = 800, height = 800 } = await sharp(D.original).metadata();
  D.resized = await sharp(D.original).resize(Math.round(width * 0.4)).jpeg({ quality: 90 }).toBuffer();
  D.compressed = await sharp(D.original).jpeg({ quality: 25 }).toBuffer();
  D.brighter = await sharp(D.original).modulate({ brightness: 1.15 }).jpeg({ quality: 90 }).toBuffer();
  const f = 0.05;
  D.cropped = await sharp(D.original)
    .extract({ left: Math.round(width * f), top: Math.round(height * f), width: Math.round(width * (1 - 2 * f)), height: Math.round(height * (1 - 2 * f)) })
    .jpeg({ quality: 90 })
    .toBuffer();
  D.webp = await sharp(D.original).webp({ quality: 70 }).toBuffer();
  D.png = await sharp(D.original).png().toBuffer();
  // Pixels stored rotated, with an EXIF tag saying how to turn them upright: the same photo once oriented.
  D.exifRotated = await sharp(D.original).rotate(90).withMetadata({ orientation: 8 }).jpeg().toBuffer();
  D.unrelatedA = await scene(15838);
  D.unrelatedB = await scene(23757);
  D.unrelatedC = await scene(31676);
  D.plain = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#f4f4f4' } }).jpeg().toBuffer();
  D.huge = await sharp({ create: { width: 1200, height: 300, channels: 3, background: '#888' } }).png().toBuffer();
  D.corrupt = Buffer.concat([D.original.subarray(0, 600), Buffer.alloc(400, 0)]);
  D.notImage = Buffer.from('<?php echo "not a photo"; ?>'.repeat(20));
};

// Photo links resolve to dataset files; anything else is "not found".
const LINKS = new Map<string, Buffer>();
const link = (name: keyof typeof D) => {
  const url = `https://photos.example.com/${name}.jpg`;
  LINKS.set(url, D[name]);
  return url;
};

// ---------- Database & people ----------

let mongod: MongoMemoryServer;
const PASSWORD = 'Secret123';
type Who = 'admin' | 'seller' | 'other' | 'customer';
const tokens = {} as Record<Who, string>;
const userIds = {} as Record<Who, string>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};

let seq = 0;
const createListing = async (image: string, who: Who = 'seller', title = `Studio speaker ${++seq}`) => {
  const res = await call('post', '/products', who, { title, category: 'audio', price: 3000 + seq, stock: 5, image, description: 'A compact speaker with deep bass.', highlights: [] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return String(res.body.product.id ?? res.body.product._id);
};
/** Runs the moderation worker (photo checks included) until the queue is empty. */
const drain = async () => {
  for (let i = 0; i < 10; i++) if (!(await processModerationJobs(20))) break;
};
const moderationOf = async (id: string) => ((await ListingModeration.findOne({ product: id }).lean()) as unknown as { status: string; hits: { ruleId: string; source: string }[] } | null);
const matchesOf = (id: string) => CopiedImageMatch.find({ product: id }).lean() as unknown as Promise<{ _id: unknown; relation: string; level: string; status: string; matchedProduct: unknown }[]>;

before(async () => {
  await buildDataset();
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init(), User.init(), ListingModeration.init(), ModerationAuditLog.init(), ModerationRule.init(), ImageHash.init(), CopiedImageMatch.init(), ImageWhitelist.init(), ImageHashMaintenance.init()]);
  await Category.create([{ slug: 'audio', name: 'Audio', image: 'https://example.com/c1.jpg' }]);
  const shop = (shopName: string, slug: string) => ({ shopName, slug, businessType: 'individual', status: 'approved', appliedAt: new Date() });
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Photo Admin', role: 'admin' },
    seller: { name: 'Sami Seller', role: 'seller', phone: '01711111111', seller: shop('Sami Sound', 'sami-sound') },
    other: { name: 'Ola Other', role: 'seller', phone: '01722222222', seller: shop('Ola Audio', 'ola-audio') },
    customer: { name: 'Cara Customer' },
  };
  for (const [who, extra] of Object.entries(people) as [Who, Record<string, unknown>][]) {
    const u = await User.create({ email: `photo-${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...extra });
    userIds[who] = String(u._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `photo-${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  setPhotoLoader(async (photo) => {
    const bytes = LINKS.get(photo.url);
    if (!bytes) throw new ImageSourceError('The photo link could not be downloaded', false);
    return bytes;
  });
});

beforeEach(async () => {
  resetModerationWorker();
  resetRuleState();
  clearMedianCache();
  clearWhitelistCache();
  delete process.env.IMAGE_HASH_ALGORITHM_VERSION;
  delete process.env.IMAGE_HASHING_ENABLED;
  await Promise.all([
    Product.deleteMany({}),
    ListingModeration.deleteMany({}),
    ModerationAuditLog.deleteMany({}),
    ModerationRule.deleteMany({}),
    ImageHash.deleteMany({}),
    CopiedImageMatch.deleteMany({}),
    ImageWhitelist.deleteMany({}),
    ImageHashMaintenance.deleteMany({}),
  ]);
});

after(async () => {
  setPhotoLoader(null);
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// ---------- The hashing engine ----------

describe('hashing engine', () => {
  it('1. Hamming distance counts differing bits with BigInt, and refuses hashes of different sizes', () => {
    assert.equal(H.hammingDistance('ffffffffffffffff', 'ffffffffffffffff'), 0);
    assert.equal(H.hammingDistance('0000000000000000', 'ffffffffffffffff'), 64);
    assert.equal(H.hammingDistance('00000000000000f0', '000000000000000f'), 8);
    assert.throws(() => H.hammingDistance('ff', 'ffff'));
  });

  it('2. the same file gives the same SHA-256 and an exact match scored 100', async () => {
    const [a, b] = await Promise.all([H.fingerprintImage(D.original), H.fingerprintImage(Buffer.from(D.original))]);
    assert.equal(a.sha256, b.sha256);
    assert.equal(a.sha256, crypto.createHash('sha256').update(D.original).digest('hex'));
    assert.match(a.phash, /^[0-9a-f]{16}$/);
    assert.match(a.dhash, /^[0-9a-f]{16}$/);
    assert.equal(a.cropHashes.length, H.CROP_REGIONS.length);
    const c = H.comparePhotos(a, b);
    assert.ok(c);
    assert.equal(c.level, 'exact');
    assert.equal(c.method, 'sha256');
    assert.equal(c.score, 100);
  });

  for (const variant of ['resized', 'compressed', 'brighter', 'webp', 'png', 'exifRotated'] as const) {
    it(`3. a ${variant} copy is found by its perceptual hashes, not as an exact copy`, async () => {
      const [orig, copy] = await Promise.all([H.fingerprintImage(D.original), H.fingerprintImage(D[variant])]);
      assert.notEqual(orig.sha256, copy.sha256);
      const c = H.comparePhotos(copy, orig);
      assert.ok(c, `${variant} was missed: pHash ${H.hammingDistance(orig.phash, copy.phash)}, dHash ${H.hammingDistance(orig.dhash, copy.dhash)}`);
      assert.notEqual(c.level, 'exact');
      assert.ok(c.score > 0 && c.score < 100);
    });
  }

  it('4. a cropped copy is found, and reported as a perceptual or crop match (never exact)', async () => {
    const [orig, crop] = await Promise.all([H.fingerprintImage(D.original), H.fingerprintImage(D.cropped)]);
    const c = H.comparePhotos(crop, orig);
    assert.ok(c);
    assert.ok(['phash', 'dhash', 'crop'].includes(c.method));
    assert.notEqual(c.level, 'exact');
  });

  it('5. unrelated photos are not matched (no false positives in the set)', async () => {
    const fps = await Promise.all([D.original, D.unrelatedA, D.unrelatedB, D.unrelatedC].map((b) => H.fingerprintImage(b)));
    for (let i = 0; i < fps.length; i++)
      for (let j = i + 1; j < fps.length; j++) assert.equal(H.comparePhotos(fps[i], fps[j]), null, `photos ${i} and ${j} were matched`);
  });

  it('6. corrupt files, non-images and oversized pictures are refused with a clear error', async () => {
    await assert.rejects(H.fingerprintImage(D.corrupt), (e: unknown) => e instanceof H.ImageHashError);
    await assert.rejects(H.fingerprintImage(D.notImage), (e: unknown) => e instanceof H.ImageHashError && e.code === 'unsupported');
    const cfg = { ...imageHashingConfig(), maxDimension: 1000 };
    await assert.rejects(H.fingerprintImage(D.huge, cfg), (e: unknown) => e instanceof H.ImageHashError && e.code === 'dimensions');
    const small = { ...imageHashingConfig(), maxFileSize: 1000 };
    await assert.rejects(H.fingerprintImage(D.original, small), (e: unknown) => e instanceof H.ImageHashError && e.code === 'too_large');
  });

  it('7. a plain picture is marked low-detail: only exact copies count, never perceptual look-alikes', async () => {
    const plain = await H.fingerprintImage(D.plain);
    assert.equal(plain.lowDetail, true);
    assert.equal(plain.buckets.filter((b) => b.startsWith('p') || b.startsWith('d')).length, 0);
    const other = await H.fingerprintImage(await sharp({ create: { width: 300, height: 300, channels: 3, background: '#f0f0f0' } }).png().toBuffer());
    assert.equal(H.comparePhotos(plain, other), null);
  });

  it('8. hashing never modifies the original bytes', async () => {
    const before = Buffer.from(D.original);
    await H.fingerprintImage(D.original);
    assert.ok(before.equals(D.original));
  });

  it('9. photo links to private or reserved addresses are refused', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.10', '169.254.169.254', '::1', 'fd00::1']) assert.equal(isPublicAddress(ip), false, ip);
    assert.equal(isPublicAddress('8.8.8.8'), true);
  });
});

// ---------- Listings, moderation and admins ----------

describe('listing integration', () => {
  it('10. another seller’s identical photo sends the listing to review with the neutral message, revealing nothing', async () => {
    const theirs = await createListing(link('original'), 'other', 'Ola’s secret speaker');
    await drain();
    const mine = await createListing(link('original'));
    await drain();

    const record = await moderationOf(mine);
    assert.ok(record);
    assert.equal(record.status, 'pending_review');
    assert.ok(record.hits.some((h) => h.ruleId === 'IMG-COPIED' && h.source === 'image_hash'));
    const [match] = await matchesOf(mine);
    assert.equal(match.relation, 'other_seller');
    assert.equal(match.level, 'exact');
    assert.equal(match.status, 'open');
    assert.equal(String(match.matchedProduct), theirs);

    const seen = await call('get', `/seller/moderation/listings/${mine}`, 'seller');
    assert.equal(seen.status, 200);
    const text = JSON.stringify(seen.body);
    assert.ok(text.includes('We found an image that appears similar to an existing product image. Your listing has been sent for review.'));
    assert.ok(!text.includes(theirs) && !text.includes(userIds.other) && !text.includes('Ola'), 'the other seller must stay anonymous');
  });

  it('11. a resized copy of another listing’s photo is found too', async () => {
    await createListing(link('original'), 'other');
    await drain();
    const mine = await createListing(link('resized'));
    await drain();
    const [match] = await matchesOf(mine);
    assert.ok(match);
    assert.notEqual(match.level, 'exact');
  });

  it('12. the same seller reusing a photo is flagged with the own-duplicate message, not sent as copying', async () => {
    await createListing(link('original'));
    await drain();
    const second = await createListing(link('original'));
    await drain();
    const record = await moderationOf(second);
    assert.ok(record?.hits.some((h) => h.ruleId === 'IMG-OWN-DUP'));
    assert.ok(!record?.hits.some((h) => h.ruleId === 'IMG-COPIED'));
    const [match] = await matchesOf(second);
    assert.equal(match.relation, 'own');
    const seen = await call('get', `/seller/moderation/listings/${second}`, 'seller');
    assert.ok(JSON.stringify(seen.body).includes('An identical image already exists in your product listings.'));
  });

  it('13. an unrelated photo is not matched and the listing is approved', async () => {
    await createListing(link('original'), 'other');
    await drain();
    const mine = await createListing(link('unrelatedA'));
    await drain();
    assert.equal((await matchesOf(mine)).length, 0);
    assert.equal((await moderationOf(mine))?.status, 'approved');
  });

  it('14. multiple uploads: an admin’s uploaded photos are hashed from the original bytes', async () => {
    const res = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('data', JSON.stringify({ title: 'Store speaker', category: 'audio', price: 4500, stock: 3, description: 'Our own speaker.' }))
      .attach('images', D.original, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .attach('images', D.unrelatedB, { filename: 'b.jpg', contentType: 'image/jpeg' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const id = String(res.body.product.id ?? res.body.product._id);
    const records = (await ImageHash.find({ product: id }).lean()) as unknown as { status: string; source: string; sha256: string }[];
    assert.equal(records.length, 2);
    assert.ok(records.every((r) => r.status === 'ok' && r.source === 'original_upload'));
    assert.ok(records.some((r) => r.sha256 === crypto.createHash('sha256').update(D.original).digest('hex')));
  });

  it('15. deleting a product removes its photo hashes and undecided matches', async () => {
    await createListing(link('original'), 'other');
    await drain();
    const mine = await createListing(link('original'));
    await drain();
    assert.ok((await ImageHash.countDocuments({ product: mine })) > 0);
    const res = await call('delete', `/products/${mine}`, 'seller');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await ImageHash.countDocuments({ product: mine }), 0);
    assert.equal(await CopiedImageMatch.countDocuments({ product: mine, status: 'open' }), 0);
  });
});

describe('check before saving', () => {
  it('16. sellers get the message and their own listings only; admins see the match details; others are refused', async () => {
    const theirs = await createListing(link('original'), 'other');
    await drain();
    const url = link('compressed');

    const seller = await call('post', '/products/images/check-duplicates', 'seller', { imageUrl: url });
    assert.equal(seller.status, 200, JSON.stringify(seller.body));
    assert.equal(seller.body.duplicateDetected, true);
    assert.equal(seller.body.matches[0].relation, 'other_seller');
    assert.equal(seller.body.matches[0].productId, undefined);
    assert.equal(seller.body.matches[0].sellerId, undefined);
    assert.ok(!JSON.stringify(seller.body).includes(theirs));

    const own = await call('post', '/products/images/check-duplicates', 'other', { imageUrl: link('original') });
    assert.equal(own.body.detectionType, 'EXACT_MATCH');
    assert.equal(own.body.message, 'An identical image already exists in your product listings.');
    assert.equal(own.body.matches[0].productId, theirs);
    // The listing being edited is left out.
    const editing = await call('post', '/products/images/check-duplicates', 'other', { imageUrl: link('original'), productId: theirs });
    assert.equal(editing.body.duplicateDetected, false);

    const admin = await call('post', '/products/images/check-duplicates', 'admin', { imageUrl: url });
    assert.equal(admin.body.matches[0].productId, theirs);
    assert.equal(admin.body.matches[0].sellerId, userIds.other);

    assert.equal((await call('post', '/products/images/check-duplicates', 'customer', { imageUrl: url })).status, 403);
    assert.equal((await call('post', '/products/images/check-duplicates', undefined, { imageUrl: url })).status, 401);
    const bad = await call('post', '/products/images/check-duplicates', 'seller', { imageUrl: link('notImage') });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.code, 'PHOTO_UNREADABLE');
    // Hashes are computed on the server only: a client-sent hash is refused.
    assert.equal((await call('post', '/products/images/check-duplicates', 'seller', { imageUrl: url, sha256: 'abc' })).status, 400);
  });
});

describe('admin review', () => {
  const heldListing = async () => {
    await createListing(link('original'), 'other');
    await drain();
    const mine = await createListing(link('original'));
    await drain();
    const [match] = await matchesOf(mine);
    return { mine, matchId: String(match._id) };
  };

  it('17. admins list and open matches; sellers and customers cannot', async () => {
    const { matchId } = await heldListing();
    const list = await call('get', '/admin/moderation/copied-images', 'admin');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.counts.open, 1);
    assert.equal(list.body.matches[0].id, matchId);
    const one = await call('get', `/admin/moderation/copied-images/${matchId}`, 'admin');
    assert.equal(one.status, 200);
    assert.equal(one.body.match.relation, 'other_seller');
    assert.equal((await call('get', '/admin/moderation/copied-images', 'seller')).status, 403);
    assert.equal((await call('get', '/admin/moderation/copied-images', 'customer')).status, 403);
    assert.equal((await call('get', '/admin/moderation/copied-images/000000000000000000000000', 'admin')).status, 404);
  });

  it('18. false positive clears the match, approves the listing, is audited, and the pair is not reported again', async () => {
    const { mine, matchId } = await heldListing();
    const res = await call('post', `/admin/moderation/copied-images/${matchId}/false-positive`, 'admin', { reason: 'Different speaker' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.match.status, 'false_positive');
    assert.equal((await moderationOf(mine))?.status, 'approved');
    assert.ok(await ModerationAuditLog.exists({ action: 'photo_false_positive' }));
    // The seller edits the listing: the cleared pair stays cleared.
    await call('patch', `/products/${mine}`, 'seller', { description: 'A compact speaker with deeper bass.' });
    await drain();
    assert.equal(await CopiedImageMatch.countDocuments({ product: mine, status: 'open' }), 0);
  });

  it('19. reject needs a reason and rejects the listing; flag keeps it for follow-up', async () => {
    const { mine, matchId } = await heldListing();
    assert.equal((await call('post', `/admin/moderation/copied-images/${matchId}/reject`, 'admin', {})).status, 400);
    const flag = await call('post', `/admin/moderation/copied-images/${matchId}/flag`, 'admin', { reason: 'Check with the brand' });
    assert.equal(flag.body.match.status, 'flagged');
    assert.equal((await moderationOf(mine))?.status, 'pending_review');
    const reject = await call('post', `/admin/moderation/copied-images/${matchId}/reject`, 'admin', { reason: 'This photo belongs to another shop.' });
    assert.equal(reject.status, 200, JSON.stringify(reject.body));
    assert.equal(reject.body.match.status, 'confirmed');
    assert.equal((await moderationOf(mine))?.status, 'rejected');
  });

  it('20. a whitelisted photo (e.g. the manufacturer’s) is not reported for new listings', async () => {
    const { matchId } = await heldListing();
    const res = await call('post', `/admin/moderation/copied-images/${matchId}/whitelist`, 'admin', { reason: 'Official brand photo' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await ImageWhitelist.countDocuments({}), 1);
    const third = await createListing(link('original'));
    await drain();
    assert.equal(await CopiedImageMatch.countDocuments({ product: third, status: 'open' }), 0);
  });
});

describe('maintenance', () => {
  it('21. stats count photos, and reprocessing re-hashes outdated ones after a version change', async () => {
    await createListing(link('original'), 'other');
    await createListing(link('unrelatedA'));
    await drain();
    await processImageHashQueue(50);
    let stats = (await call('get', '/admin/moderation/image-hash-stats', 'admin')).body.stats;
    assert.equal(stats.totalImages, 2);
    assert.equal(stats.hashed, 2);
    assert.equal(stats.missing, 0);

    process.env.IMAGE_HASH_ALGORITHM_VERSION = '2';
    stats = (await call('get', '/admin/moderation/image-hash-stats', 'admin')).body.stats;
    assert.equal(stats.outdated, 2);
    const run = await call('post', '/admin/moderation/reprocess-image-hashes', 'admin', { scope: 'outdated' });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.queued, 2);
    await processImageHashQueue(50);
    stats = (await call('get', '/admin/moderation/image-hash-stats', 'admin')).body.stats;
    assert.equal(stats.outdated, 0);
    assert.equal(stats.hashed, 2);
    assert.equal((await call('post', '/admin/moderation/reprocess-image-hashes', 'admin', { scope: 'everything' })).status, 400);
    assert.equal((await call('post', '/admin/moderation/reprocess-image-hashes', 'seller', { scope: 'all' })).status, 403);
  });

  it('22. a photo that cannot be downloaded is retried, then marked failed, and never held against the seller', async () => {
    const id = await createListing('https://photos.example.com/missing.jpg');
    await drain();
    for (let i = 0; i < 5; i++) {
      await ImageHash.updateMany({ product: id }, { $set: { retryAt: new Date(0) } });
      await processImageHashQueue(10);
    }
    const record = (await ImageHash.findOne({ product: id }).lean()) as unknown as { status: string; attempts: number } | null;
    assert.equal(record?.status, 'failed');
    assert.ok(!(await moderationOf(id))?.hits.some((h) => h.source === 'image_hash'));
  });
});
