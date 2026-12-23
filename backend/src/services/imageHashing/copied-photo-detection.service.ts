// Copied-photo detection (docs/COPIED_PHOTOS.md).
//
//   product saved â”€â”€â–¶ indexProductPhotos()   one ImageHash per photo: hashed now from the uploaded bytes (admin
//                                            uploads), otherwise queued "pending" for the worker; removed photos'
//                                            hashes are deleted
//   moderation worker â”€â”€â–¶ checkListingPhotos() hashes what is still pending, compares every photo of the listing
//                                            with the others (exact SHA-256, then candidates sharing a hash segment,
//                                            then exact Hamming distances), stores each match as a CopiedImageMatch
//                                            and returns findings for the IMG-COPIED / IMG-OWN-DUP rules
//   worker loop â”€â”€â–¶ processImageHashQueue()  photos of every product (admin products too, and reprocessing)
//
// A match is evidence for a person, never a verdict: the same manufacturer photo is often used by several honest
// sellers. Exact and very similar photos of another seller send the listing to review; possible matches only flag it;
// nothing here rejects a listing. Admins authorize, whitelist, mark false positives or confirm misuse.

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import type {
  CopiedPhotoMatch,
  HashReprocessScope,
  ImageHashStats,
  PhotoCheckMatch,
  PhotoCheckResponse,
  PhotoMatchStatus,
} from '@shopsphere/shared';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import CopiedImageMatch, { CLEARED_STATUSES } from '../../models/CopiedImageMatch.ts';
import ImageHash from '../../models/ImageHash.ts';
import ImageHashMaintenance from '../../models/ImageHashMaintenance.ts';
import ImageWhitelist from '../../models/ImageWhitelist.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import type { PhotoMatchFinding } from '../listingModeration/engine.ts';
import { comparePhotos, fingerprintImage, hammingDistance, ImageHashError, type Comparable, type Comparison, type ImageFingerprint } from './image-hashing.service.ts';
import { ImageSourceError, loadPhoto } from './imageSource.ts';

type Id = mongoose.Types.ObjectId | string;
const oid = (id: Id) => (typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id);
const str = (v: unknown) => (v == null ? null : String(v));

interface ProductImageLike {
  _id?: unknown;
  secure_url: string;
  provider: string;
  public_id?: string;
}
interface ProductLike {
  _id: unknown;
  seller?: unknown;
  images?: ProductImageLike[];
  image?: string | null;
}

interface Photo {
  imageId: string;
  url: string;
  provider: string;
  publicId: string;
}

/** A product's photos, in order (a product from before photo lists: its single photo link). */
export const photosOf = (p: ProductLike): Photo[] => {
  const list = (p.images ?? []).filter((i) => i?.secure_url);
  if (list.length) return list.map((i) => ({ imageId: str(i._id) ?? '', url: i.secure_url, provider: i.provider || 'external', publicId: i.public_id ?? '' }));
  return p.image ? [{ imageId: '', url: String(p.image), provider: 'external', publicId: '' }] : [];
};

/** What a stored hash record holds for comparing. */
interface HashDoc {
  _id: mongoose.Types.ObjectId;
  product: mongoose.Types.ObjectId;
  seller: mongoose.Types.ObjectId | null;
  imageUrl: string;
  sha256: string;
  perceptualHash: string;
  differenceHash: string;
  cropHashes: string[];
  buckets?: string[];
  lowDetail: boolean;
  hashVersion: number;
}

const comparable = (d: Pick<HashDoc, 'sha256' | 'perceptualHash' | 'differenceHash' | 'cropHashes' | 'lowDetail'>): Comparable => ({
  sha256: d.sha256,
  phash: d.perceptualHash,
  dhash: d.differenceHash,
  cropHashes: d.cropHashes ?? [],
  lowDetail: Boolean(d.lowDetail),
});

const fingerprintFields = (fp: ImageFingerprint, source: 'original_upload' | 'stored_copy' | 'remote') => ({
  status: 'ok' as const,
  sha256: fp.sha256,
  perceptualHash: fp.phash,
  differenceHash: fp.dhash,
  cropHashes: fp.cropHashes,
  buckets: fp.buckets,
  hashVersion: imageHashingConfig().version,
  hashSize: fp.hashSize,
  imageWidth: fp.width,
  imageHeight: fp.height,
  imageFormat: fp.format,
  imageBytes: fp.bytes,
  lowDetail: fp.lowDetail,
  source,
  error: null,
  lockedUntil: null,
  lockToken: null,
  hashedAt: new Date(),
});

// ---------- Indexing a product's photos ----------

/**
 * Keeps the product's ImageHash records in step with its photos: new photos are hashed now when their original bytes
 * are at hand (`originals`, by URL: an admin's upload), otherwise queued; photos the product no longer has lose their
 * hashes. Never throws: a product save must not fail because of photo hashing.
 */
export const indexProductPhotos = async (product: ProductLike, originals?: Map<string, Buffer>) => {
  const cfg = imageHashingConfig();
  if (!cfg.enabled) return;
  try {
    const productId = oid(product._id as Id);
    const photos = photosOf(product);
    await ImageHash.deleteMany({ product: productId, imageUrl: { $nin: photos.map((p) => p.url) } });
    for (const photo of photos) {
      const base = { seller: product.seller ?? null, imageId: photo.imageId, storageProvider: photo.provider, storagePublicId: photo.publicId };
      const existing = (await ImageHash.findOne({ product: productId, imageUrl: photo.url }).select('status hashVersion').lean()) as { status: string; hashVersion: number | null } | null;
      const current = existing?.status === 'ok' && existing.hashVersion === cfg.version;
      const original = originals?.get(photo.url);
      if (current) {
        await ImageHash.updateOne({ product: productId, imageUrl: photo.url }, { $set: base });
        continue;
      }
      if (original) {
        try {
          const fp = await fingerprintImage(original, cfg);
          await ImageHash.updateOne({ product: productId, imageUrl: photo.url }, { $set: { ...base, ...fingerprintFields(fp, 'original_upload'), attempts: 0 } }, { upsert: true });
          continue;
        } catch {
          // Unusual for a photo that passed the upload checks: hashed again from storage by the worker.
        }
      }
      await ImageHash.updateOne(
        { product: productId, imageUrl: photo.url },
        { $set: { ...base, status: 'pending', attempts: 0, retryAt: new Date(), error: null, lockedUntil: null, lockToken: null } },
        { upsert: true },
      );
    }
  } catch (err) {
    console.error('[photos] indexing failed:', (err as Error).message);
  }
};

/** The product was deleted: its photo hashes go, and so do matches nobody decided about. Decided ones stay as history. */
export const forgetProductPhotos = async (productId: Id) => {
  await Promise.all([ImageHash.deleteMany({ product: oid(productId) }), CopiedImageMatch.deleteMany({ product: oid(productId), status: 'open' })]).catch((err) =>
    console.error('[photos] cleanup failed:', (err as Error).message),
  );
};

// ---------- The hashing queue ----------

const backoffMs = (attempt: number) => Math.min(30 * 60_000, 30_000 * 2 ** attempt);

/** Hashes one claimed record (lockToken = token). Returns its new status. */
const hashClaimed = async (doc: { _id: mongoose.Types.ObjectId; imageUrl: string; storageProvider: string; storagePublicId: string; attempts: number }, token: string) => {
  const cfg = imageHashingConfig();
  const mine = { _id: doc._id, lockToken: token };
  try {
    const bytes = await loadPhoto({ url: doc.imageUrl, provider: doc.storageProvider, publicId: doc.storagePublicId });
    const fp = await fingerprintImage(bytes, cfg);
    await ImageHash.updateOne(mine, { $set: { ...fingerprintFields(fp, doc.storageProvider === 'external' ? 'remote' : 'stored_copy'), attempts: doc.attempts + 1 } });
    return 'ok' as const;
  } catch (err) {
    const attempts = doc.attempts + 1;
    const transient = err instanceof ImageSourceError ? err.transient : !(err instanceof ImageHashError);
    const message = err instanceof ImageSourceError || err instanceof ImageHashError ? err.message : 'The photo couldnâ€™t be processed';
    if (transient && attempts < cfg.maxAttempts) {
      await ImageHash.updateOne(mine, { $set: { status: 'pending', attempts, retryAt: new Date(Date.now() + backoffMs(attempts)), error: message, lockedUntil: null, lockToken: null } });
      return 'pending' as const;
    }
    await ImageHash.updateOne(mine, { $set: { status: 'failed', attempts, error: message, lockedUntil: null, lockToken: null } });
    return 'failed' as const;
  }
};

const claimFilter = (now: Date): Record<string, unknown> => ({ status: 'pending', retryAt: { $lte: now }, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] });

const claim = async (extra: Record<string, unknown> = {}) => {
  const now = new Date();
  const token = crypto.randomBytes(12).toString('hex');
  const doc = (await ImageHash.findOneAndUpdate(
    { ...claimFilter(now), ...extra },
    { $set: { lockedUntil: new Date(now.getTime() + imageHashingConfig().lockMs), lockToken: token } },
    { sort: { retryAt: 1 }, returnDocument: 'after' },
  ).lean()) as unknown as { _id: mongoose.Types.ObjectId; imageUrl: string; storageProvider: string; storagePublicId: string; attempts: number } | null;
  return doc ? { doc, token } : null;
};

/** Hashes due photos, up to `batch`. Returns how many were handled. */
export const processImageHashQueue = async (batch = imageHashingConfig().batch) => {
  if (!imageHashingConfig().enabled) return 0;
  let handled = 0;
  for (; handled < batch; handled++) {
    const next = await claim();
    if (!next) break;
    await hashClaimed(next.doc, next.token);
  }
  if (!handled) await finishMaintenanceIfDone();
  return handled;
};

/** Hashes this product's pending photos now (the moderation worker needs them). Locked ones are left to their worker. */
const hashProductNow = async (productId: mongoose.Types.ObjectId) => {
  for (let i = 0; i < 25; i++) {
    const next = await claim({ product: productId });
    if (!next) break;
    await hashClaimed(next.doc, next.token);
  }
};

// ---------- Whitelist ----------

let whitelistCache: { at: number; items: { sha256: string; perceptualHash: string | null; hashVersion: number }[] } | null = null;
const whitelist = async () => {
  if (!whitelistCache || Date.now() - whitelistCache.at > 60_000) {
    const items = (await ImageWhitelist.find().select('sha256 perceptualHash hashVersion').lean()) as unknown as { sha256: string; perceptualHash: string | null; hashVersion: number }[];
    whitelistCache = { at: Date.now(), items };
  }
  return whitelistCache.items;
};
export const clearWhitelistCache = () => {
  whitelistCache = null;
};

const isWhitelisted = (c: Comparable, list: Awaited<ReturnType<typeof whitelist>>) => {
  const cfg = imageHashingConfig();
  return list.some(
    (w) => w.sha256 === c.sha256 || (!c.lowDetail && w.perceptualHash && w.hashVersion === cfg.version && w.perceptualHash.length === c.phash.length && hammingDistance(w.perceptualHash, c.phash) <= cfg.highDistance),
  );
};

// ---------- Finding similar photos ----------

interface Candidate {
  doc: HashDoc;
  comparison: Comparison;
}

const LEVEL_RANK = { exact: 0, high: 1, potential: 2 } as const;

/**
 * Photos like this one, best first. Never the whole collection: exact copies come from the SHA-256 index; similar ones
 * from the photos sharing at least one hash segment (indexed), ordered by how many they share, at most
 * IMAGE_HASH_MAX_CANDIDATES; only those get an exact Hamming distance.
 */
export const findSimilar = async (target: Comparable & { buckets: string[] }, { excludeProduct, limit }: { excludeProduct?: Id; limit?: number } = {}) => {
  const cfg = imageHashingConfig();
  const list = await whitelist();
  if (isWhitelisted(target, list)) return [];
  const exclude = excludeProduct ? { product: { $ne: oid(excludeProduct) } } : {};
  const fields = { product: 1, seller: 1, imageUrl: 1, sha256: 1, perceptualHash: 1, differenceHash: 1, cropHashes: 1, lowDetail: 1, hashVersion: 1 };
  const [exact, similar] = await Promise.all([
    ImageHash.find({ status: 'ok', sha256: target.sha256, ...exclude }).select(fields).limit(cfg.maxCandidates).lean() as unknown as Promise<HashDoc[]>,
    target.lowDetail || !target.buckets.length
      ? Promise.resolve([] as HashDoc[])
      : (ImageHash.aggregate([
          { $match: { status: 'ok', hashVersion: cfg.version, buckets: { $in: target.buckets }, ...exclude } },
          { $project: { ...fields, shared: { $size: { $setIntersection: ['$buckets', target.buckets] } } } },
          { $sort: { shared: -1, _id: 1 } },
          { $limit: cfg.maxCandidates },
        ]) as unknown as Promise<HashDoc[]>),
  ]);
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const doc of [...exact, ...similar]) {
    const key = String(doc._id);
    if (seen.has(key) || !doc.sha256) continue;
    seen.add(key);
    const c = comparable(doc);
    // A photo from an older algorithm is only comparable byte for byte.
    if (doc.hashVersion !== cfg.version && doc.sha256 !== target.sha256) continue;
    const comparison = comparePhotos(target, c, cfg);
    if (!comparison || isWhitelisted(c, list)) continue;
    out.push({ doc, comparison });
  }
  out.sort((a, b) => LEVEL_RANK[a.comparison.level] - LEVEL_RANK[b.comparison.level] || b.comparison.score - a.comparison.score);
  return out.slice(0, limit ?? cfg.maxMatches);
};

const relationOf = (seller: unknown, other: unknown): 'own' | 'other_seller' | 'store' => (!other ? 'store' : seller && String(seller) === String(other) ? 'own' : 'other_seller');

// ---------- A listing's photos (moderation worker) ----------

/**
 * Compares every photo of the listing with all other products' photos, records the matches, and returns them for the
 * moderation rules. Pairs an admin already cleared (authorized, false positive) are left out, here and in future checks.
 */
export const checkListingPhotos = async (product: ProductLike, rev: string): Promise<PhotoMatchFinding[]> => {
  const cfg = imageHashingConfig();
  if (!cfg.enabled) return [];
  const productId = oid(product._id as Id);
  await indexProductPhotos(product);
  await hashProductNow(productId);
  const photos = photosOf(product);
  const records = (await ImageHash.find({ product: productId, status: 'ok' })
    .select('+buckets')
    .lean()) as unknown as (HashDoc & { buckets: string[] })[];
  const byUrl = new Map(records.map((r) => [r.imageUrl, r]));

  const findings: PhotoMatchFinding[] = [];
  const kept: mongoose.Types.ObjectId[] = [];
  for (const [index, photo] of photos.entries()) {
    const record = byUrl.get(photo.url);
    if (!record) continue; // couldn't be hashed (see the maintenance panel); never held against the seller
    const matches = await findSimilar({ ...comparable(record), buckets: record.buckets ?? [] }, { excludeProduct: productId });
    if (!matches.length) continue;
    const cleared = (await CopiedImageMatch.find({
      status: { $in: CLEARED_STATUSES },
      $or: [{ imageHash: record._id, matchedImageHash: { $in: matches.map((m) => m.doc._id) } }, { sha256: record.sha256, matchedSha256: { $in: matches.map((m) => m.doc.sha256) } }],
    })
      .select('matchedImageHash matchedSha256')
      .lean()) as unknown as { matchedImageHash: mongoose.Types.ObjectId; matchedSha256: string }[];
    for (const { doc, comparison } of matches) {
      if (cleared.some((c) => String(c.matchedImageHash) === String(doc._id) || c.matchedSha256 === doc.sha256)) continue;
      const relation = relationOf(product.seller, doc.seller);
      const saved = await CopiedImageMatch.findOneAndUpdate(
        { imageHash: record._id, matchedImageHash: doc._id },
        {
          $set: {
            product: productId,
            seller: product.seller ?? null,
            imageUrl: record.imageUrl,
            sha256: record.sha256,
            matchedProduct: doc.product,
            matchedSeller: doc.seller ?? null,
            matchedImageUrl: doc.imageUrl,
            matchedSha256: doc.sha256,
            level: comparison.level,
            method: comparison.method,
            matchedBy: comparison.matchedBy,
            relation,
            similarityScore: comparison.score,
            phashDistance: comparison.phashDistance,
            dhashDistance: comparison.dhashDistance,
            cropDistance: comparison.cropDistance,
            rev,
          },
          $setOnInsert: { status: 'open', detectedAt: new Date() },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean();
      const match = saved as unknown as { _id: mongoose.Types.ObjectId; status: PhotoMatchStatus } | null;
      if (!match) continue;
      kept.push(match._id);
      if (CLEARED_STATUSES.includes(match.status as (typeof CLEARED_STATUSES)[number])) continue;
      findings.push({
        photo: index + 1,
        level: comparison.level,
        relation,
        method: comparison.method,
        score: comparison.score,
        distance: comparison.method === 'sha256' ? 0 : comparison.method === 'crop' ? comparison.cropDistance : comparison.method === 'dhash' ? comparison.dhashDistance : comparison.phashDistance,
        matchedProductId: String(doc.product),
        matchId: String(match._id),
      });
    }
  }
  // Matches of photos the listing no longer shows (or that no longer match) and nobody decided about.
  await CopiedImageMatch.deleteMany({ product: productId, status: 'open', _id: { $nin: kept } });
  return findings;
};

// ---------- Checking one photo (sellers before saving, admins) ----------

const SELLER_MESSAGES = {
  none: 'No similar photo was found among existing products.',
  own: 'An identical image already exists in your product listings.',
  ownSimilar: 'A very similar image already exists in your product listings.',
  other: 'We found an image that appears similar to an existing product image. A listing using it will be sent for review.',
  lowDetail: 'This photo has very little detail, so only exact copies can be found.',
};

/** Checks a photo against every product's photos without saving anything. Sellers learn nothing about others' listings. */
export const checkPhoto = async (bytes: Buffer, viewer: { id: string; role: string }, excludeProduct?: string): Promise<Omit<PhotoCheckResponse, 'success'>> => {
  const fp = await fingerprintImage(bytes);
  // The listing being edited: its own saved photo isn't a duplicate of itself. Leaving out a product only hides
  // matches from the person asking, so no ownership check is needed.
  const matches = await findSimilar(fp, { excludeProduct });
  const admin = viewer.role === 'admin';
  const titles = new Map<string, string>();
  if (matches.length) {
    const products = (await Product.find({ _id: { $in: matches.map((m) => m.doc.product) } }).select('title').lean()) as unknown as { _id: unknown; title: string }[];
    for (const p of products) titles.set(String(p._id), p.title);
  }
  const out: PhotoCheckMatch[] = matches.map(({ doc, comparison }) => {
    // For admins there is no "own": every match is another seller's or ShopSphere's.
    const relation = admin ? (doc.seller ? 'other_seller' : 'store') : relationOf(viewer.id, doc.seller);
    const mine = relation === 'own';
    return {
      relation,
      level: comparison.level,
      similarityScore: comparison.score,
      hammingDistance: comparison.phashDistance,
      dHashDistance: comparison.dhashDistance,
      matchedBy: comparison.matchedBy,
      ...((admin || mine) && { productId: String(doc.product), productTitle: titles.get(String(doc.product)) ?? '' }),
      ...(admin && { sellerId: str(doc.seller), imageUrl: doc.imageUrl }),
    };
  });
  const best = matches[0]?.comparison;
  const ownBest = out.find((m) => m.relation === 'own');
  const message = fp.lowDetail && !best ? SELLER_MESSAGES.lowDetail : !best ? SELLER_MESSAGES.none : ownBest && out[0] === ownBest ? (ownBest.level === 'exact' ? SELLER_MESSAGES.own : SELLER_MESSAGES.ownSimilar) : SELLER_MESSAGES.other;
  return {
    duplicateDetected: Boolean(best),
    detectionType: !best ? 'NONE' : best.level === 'exact' ? 'EXACT_MATCH' : best.method === 'crop' ? 'CROP_MATCH' : 'PERCEPTUAL_MATCH',
    similarityLevel: !best ? 'NONE' : best.level === 'exact' ? 'EXACT' : best.level === 'high' ? 'HIGH' : 'POTENTIAL',
    message,
    matches: out,
    lowDetail: fp.lowDetail,
  };
};

// ---------- Admin: matches ----------

interface MatchDoc {
  _id: mongoose.Types.ObjectId;
  product: mongoose.Types.ObjectId;
  seller: mongoose.Types.ObjectId | null;
  imageUrl: string;
  sha256: string;
  matchedProduct: mongoose.Types.ObjectId;
  matchedSeller: mongoose.Types.ObjectId | null;
  matchedImageHash: mongoose.Types.ObjectId;
  matchedImageUrl: string;
  matchedSha256: string;
  level: CopiedPhotoMatch['level'];
  method: CopiedPhotoMatch['method'];
  matchedBy: CopiedPhotoMatch['matchedBy'];
  relation: CopiedPhotoMatch['relation'];
  similarityScore: number;
  phashDistance: number | null;
  dhashDistance: number | null;
  cropDistance: number | null;
  status: PhotoMatchStatus;
  note: string;
  reviewedBy: mongoose.Types.ObjectId | null;
  reviewedAt: Date | null;
  detectedAt: Date;
}

/** Serialises matches with their products, shops and listing statuses (a few queries for the whole page). */
const matchesJson = async (docs: MatchDoc[]): Promise<CopiedPhotoMatch[]> => {
  const productIds = [...new Set(docs.flatMap((d) => [String(d.product), String(d.matchedProduct)]))];
  const userIds = [...new Set(docs.flatMap((d) => [d.seller, d.matchedSeller, d.reviewedBy].filter(Boolean).map(String)))];
  const [products, users, records] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).select('title').lean() as unknown as Promise<{ _id: unknown; title: string }[]>,
    User.find({ _id: { $in: userIds } }).select('name seller.shopName').lean() as unknown as Promise<{ _id: unknown; name: string; seller?: { shopName?: string } }[]>,
    ListingModeration.find({ product: { $in: docs.map((d) => d.product) } }).select('product status').lean() as unknown as Promise<{ product: unknown; status: string }[]>,
  ]);
  const title = new Map(products.map((p) => [String(p._id), p.title]));
  const name = new Map(users.map((u) => [String(u._id), u.seller?.shopName || u.name]));
  const listingStatus = new Map(records.map((r) => [String(r.product), r.status]));
  const side = (productId: unknown, sellerId: unknown, imageUrl: string) => ({
    productId: str(productId),
    productTitle: title.get(String(productId)) ?? 'Deleted product',
    imageUrl,
    sellerId: str(sellerId),
    sellerName: sellerId ? (name.get(String(sellerId)) ?? 'Unknown seller') : 'ShopSphere',
    deleted: !title.has(String(productId)),
  });
  return docs.map((d) => ({
    id: String(d._id),
    listing: side(d.product, d.seller, d.imageUrl),
    matched: side(d.matchedProduct, d.matchedSeller, d.matchedImageUrl),
    level: d.level,
    method: d.method,
    matchedBy: d.matchedBy ?? [],
    relation: d.relation,
    similarityScore: d.similarityScore,
    phashDistance: d.method === 'crop' ? d.cropDistance : d.phashDistance,
    dhashDistance: d.dhashDistance,
    status: d.status,
    listingStatus: listingStatus.get(String(d.product)) ?? null,
    note: d.note ?? '',
    reviewedBy: d.reviewedBy ? (name.get(String(d.reviewedBy)) ?? 'Admin') : null,
    reviewedAt: d.reviewedAt ? d.reviewedAt.toISOString() : null,
    detectedAt: d.detectedAt.toISOString(),
  }));
};

const STATUSES: PhotoMatchStatus[] = ['open', 'authorized', 'false_positive', 'flagged', 'confirmed'];

export const listMatches = async (q: { status: 'all' | PhotoMatchStatus; level?: string; relation?: string; productId?: string; page: number; limit: number }) => {
  const filter: Record<string, unknown> = {};
  if (q.status !== 'all') filter.status = q.status;
  if (q.level) filter.level = q.level;
  if (q.relation) filter.relation = q.relation;
  if (q.productId) filter.product = oid(q.productId);
  const scope = { ...filter };
  delete scope.status;
  const [docs, total, grouped] = await Promise.all([
    CopiedImageMatch.find(filter)
      .sort({ detectedAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean() as unknown as Promise<MatchDoc[]>,
    CopiedImageMatch.countDocuments(filter),
    CopiedImageMatch.aggregate<{ _id: PhotoMatchStatus; n: number }>([{ $match: scope }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<PhotoMatchStatus, number>;
  for (const g of grouped) counts[g._id] = g.n;
  return {
    matches: await matchesJson(docs),
    page: q.page,
    limit: q.limit,
    total,
    pages: Math.max(1, Math.ceil(total / q.limit)),
    counts: { all: Object.values(counts).reduce((a, b) => a + b, 0), ...counts },
  };
};

/** Moderation findings of the listing other than its photos (they still hold it if a photo is cleared). */
const otherFindingsOf = async (productId: Id) => {
  const record = (await ListingModeration.findOne({ product: oid(productId) }).select('hits status').lean()) as unknown as { hits: { appliedAction: string; source: string }[]; status: string } | null;
  return (record?.hits ?? []).filter((h) => h.appliedAction !== 'allow' && h.source !== 'image_hash').length;
};

export const matchDetail = async (id: string) => {
  const doc = (await CopiedImageMatch.findById(id).lean()) as unknown as MatchDoc | null;
  if (!doc) return null;
  const [others, otherFindings] = await Promise.all([
    CopiedImageMatch.find({ product: doc.product, _id: { $ne: doc._id } }).sort({ similarityScore: -1 }).limit(10).lean() as unknown as Promise<MatchDoc[]>,
    otherFindingsOf(doc.product),
  ]);
  const [match, ...rest] = await matchesJson([doc, ...others]);
  return { match, others: rest, otherFindings };
};

export type PhotoDecision = 'approve' | 'reject' | 'false-positive' | 'flag' | 'whitelist';

export const DECISION_STATUS: Record<PhotoDecision, PhotoMatchStatus> = {
  approve: 'authorized',
  reject: 'confirmed',
  'false-positive': 'false_positive',
  flag: 'flagged',
  whitelist: 'authorized',
};

/**
 * Can the listing be approved now that this photo is cleared? Only when it is held, nothing but its photos held it,
 * and no other photo match of it is still open or under suspicion.
 */
export const listingClearable = async (productId: Id) => {
  const record = (await ListingModeration.findOne({ product: oid(productId) }).select('status').lean()) as unknown as { status: string } | null;
  if (!record || !['flagged', 'pending_review'].includes(record.status)) return false;
  const [others, open] = await Promise.all([otherFindingsOf(productId), CopiedImageMatch.countDocuments({ product: oid(productId), status: { $in: ['open', 'flagged', 'confirmed'] } })]);
  return others === 0 && open === 0;
};

/** Records the decision on the match (and, for whitelist, adds the photo to the whitelist). Returns the updated match. */
export const setMatchStatus = async (id: string, decision: PhotoDecision, note: string, adminId: string) => {
  const doc = (await CopiedImageMatch.findById(id).lean()) as unknown as MatchDoc | null;
  if (!doc) return null;
  const status = DECISION_STATUS[decision];
  const now = new Date();
  await CopiedImageMatch.updateOne({ _id: doc._id }, { $set: { status, note, reviewedBy: oid(adminId), reviewedAt: now } });
  if (decision === 'whitelist') {
    const source = (await ImageHash.findById(doc.matchedImageHash).select('sha256 perceptualHash differenceHash hashVersion').lean()) as unknown as {
      sha256: string;
      perceptualHash: string;
      differenceHash: string;
      hashVersion: number;
    } | null;
    await ImageWhitelist.updateOne(
      { sha256: doc.matchedSha256 },
      {
        $setOnInsert: {
          perceptualHash: source?.perceptualHash ?? null,
          differenceHash: source?.differenceHash ?? null,
          hashVersion: source?.hashVersion ?? imageHashingConfig().version,
          imageUrl: doc.matchedImageUrl,
          product: doc.matchedProduct,
          note,
          addedBy: oid(adminId),
        },
      },
      { upsert: true },
    );
    clearWhitelistCache();
    // Every open match with the same photo is cleared with it.
    await CopiedImageMatch.updateMany(
      { status: 'open', $or: [{ matchedSha256: doc.matchedSha256 }, { sha256: doc.matchedSha256 }] },
      { $set: { status: 'authorized', note: note || 'Whitelisted photo', reviewedBy: oid(adminId), reviewedAt: now } },
    );
  }
  return doc;
};

// ---------- Maintenance ----------

const finishMaintenanceIfDone = async () => {
  const state = (await ImageHashMaintenance.findOne({ key: 'main', status: 'running' }).lean()) as unknown as { _id: unknown } | null;
  if (!state) return;
  const pending = await ImageHash.countDocuments({ status: 'pending' });
  if (!pending) await ImageHashMaintenance.updateOne({ key: 'main', status: 'running' }, { $set: { status: 'idle', finishedAt: new Date() } });
};

export const hashStats = async (): Promise<ImageHashStats> => {
  const cfg = imageHashingConfig();
  const [photoCount, grouped, outdated, lowDetail, whitelisted, openMatches, state, failures] = await Promise.all([
    Product.aggregate<{ n: number }>([{ $project: { n: { $cond: [{ $gt: [{ $size: { $ifNull: ['$images', []] } }, 0] }, { $size: '$images' }, { $cond: [{ $ifNull: ['$image', false] }, 1, 0] }] } } }, { $group: { _id: null, n: { $sum: '$n' } } }]),
    ImageHash.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ImageHash.countDocuments({ status: 'ok', hashVersion: { $ne: cfg.version } }),
    ImageHash.countDocuments({ status: 'ok', lowDetail: true }),
    ImageWhitelist.countDocuments(),
    CopiedImageMatch.countDocuments({ status: 'open' }),
    ImageHashMaintenance.findOne({ key: 'main' }).lean() as unknown as Promise<{ status: 'idle' | 'running'; scope: HashReprocessScope | null; startedAt: Date | null; finishedAt: Date | null; queued: number } | null>,
    ImageHash.find({ status: 'failed' }).sort({ updatedAt: -1 }).limit(8).select('product imageUrl error updatedAt').lean() as unknown as Promise<{ product: unknown; imageUrl: string; error: string | null; updatedAt: Date }[]>,
  ]);
  const by = Object.fromEntries(grouped.map((g) => [g._id, g.n])) as Record<string, number>;
  const ok = by.ok ?? 0;
  const known = ok + (by.pending ?? 0) + (by.failed ?? 0);
  const totalImages = photoCount[0]?.n ?? 0;
  return {
    enabled: cfg.enabled,
    version: cfg.version,
    totalImages,
    hashed: ok - outdated,
    outdated,
    pending: by.pending ?? 0,
    failed: by.failed ?? 0,
    missing: Math.max(0, totalImages - known),
    lowDetail,
    whitelisted,
    openMatches,
    maintenance: {
      status: state?.status ?? 'idle',
      scope: state?.scope ?? null,
      startedAt: state?.startedAt ? state.startedAt.toISOString() : null,
      finishedAt: state?.finishedAt ? state.finishedAt.toISOString() : null,
      queued: state?.queued ?? 0,
    },
    recentFailures: failures.map((f) => ({ productId: str(f.product), imageUrl: f.imageUrl, error: f.error ?? 'Unknown error', at: f.updatedAt.toISOString() })),
  };
};

/**
 * Queues photos for (re)hashing: missing (photos without a record), outdated (an older algorithm version), failed, or
 * all. Hash records of deleted products are removed on the way. Returns null if a run is already going on.
 */
export const startReprocess = async (scope: HashReprocessScope, adminId: string) => {
  const now = new Date();
  const taken = await ImageHashMaintenance.findOneAndUpdate(
    { key: 'main', status: { $ne: 'running' } },
    { $set: { status: 'running', scope, startedAt: now, finishedAt: null, startedBy: oid(adminId), queued: 0 } },
    { upsert: true, returnDocument: 'after' },
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return null; // running: the upsert collided with the running document
    throw err;
  });
  if (!taken) return null;

  const cfg = imageHashingConfig();
  const requeue = { status: 'pending', attempts: 0, retryAt: now, error: null, lockedUntil: null, lockToken: null };
  let queued = 0;
  // Orphans: hashes of products that no longer exist.
  const productIds = (await ImageHash.distinct('product')) as mongoose.Types.ObjectId[];
  const existing = new Set(((await Product.find({ _id: { $in: productIds } }).select('_id').lean()) as unknown as { _id: unknown }[]).map((p) => String(p._id)));
  const orphans = productIds.filter((id) => !existing.has(String(id)));
  const removed = orphans.length ? (await ImageHash.deleteMany({ product: { $in: orphans } })).deletedCount : 0;

  if (scope === 'outdated' || scope === 'all') {
    queued += (await ImageHash.updateMany(scope === 'all' ? { status: { $ne: 'pending' } } : { status: 'ok', hashVersion: { $ne: cfg.version } }, { $set: requeue })).modifiedCount;
  }
  if (scope === 'failed' || scope === 'all') {
    queued += (await ImageHash.updateMany({ status: 'failed' }, { $set: requeue })).modifiedCount;
  }
  if (scope === 'missing' || scope === 'all') {
    // Every product's photos, in batches: a record is created only where none exists.
    const cursor = Product.find({}).select('seller images image').lean().cursor();
    let ops: Parameters<typeof ImageHash.bulkWrite>[0] = [];
    const flush = async () => {
      if (!ops.length) return;
      const res = await ImageHash.bulkWrite(ops, { ordered: false });
      queued += res.upsertedCount;
      ops = [];
    };
    for await (const p of cursor as AsyncIterable<ProductLike>) {
      for (const photo of photosOf(p)) {
        ops.push({
          updateOne: {
            filter: { product: p._id, imageUrl: photo.url },
            update: { $setOnInsert: { seller: p.seller ?? null, imageId: photo.imageId, storageProvider: photo.provider, storagePublicId: photo.publicId, ...requeue } },
            upsert: true,
          },
        });
      }
      if (ops.length >= 500) await flush();
    }
    await flush();
  }
  await ImageHashMaintenance.updateOne({ key: 'main' }, { $set: { queued, ...(queued === 0 && { status: 'idle', finishedAt: new Date() }) } });
  return { queued, removed };
};
