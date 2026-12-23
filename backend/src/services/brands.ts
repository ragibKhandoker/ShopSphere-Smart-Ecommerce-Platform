import type { AdminBrand, Brand as PublicBrand, BrandOption, BrandStatusFilter, ProductBrand } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Brand, { brandKey, type BrandFields } from '../models/Brand.ts';
import Product, { LISTED } from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { RESERVED_SLUGS } from '../validators/brandValidator.ts';
import { slugFromName } from '../validators/categoryValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { escapeRegex } from './productListing.ts';
import { clearRecommendationCache } from './recommendations.ts';
import { markEmbeddingsStale } from './semanticSearch/embeddingJobs.ts';

/** The brand's name is in its products' embedded text (docs/SEMANTIC_SEARCH.md). Never fails the change. */
const reembed = (filter: Record<string, unknown>) =>
  void markEmbeddingsStale(filter).catch((err: Error) => console.error('[semantic] products not queued:', err.message));

// Brands: reading them with their product counts, and keeping products in step (docs/BRANDS.md).
//
// A product belongs to a brand by `brandId`. Its `brand` text is always that brand's name, so renaming a
// brand renames it on its products. Products from before the brand list only have the text: they are
// linked when a brand with that name is added, or all at once by `npm run create-brands`.

type Id = mongoose.Types.ObjectId;
type Filter = Record<string, unknown>;
export type BrandDoc = BrandFields & { _id: Id };

// ---------- Counting ----------

/** How many products each of these brands has. Brands without any are left out. */
const countProducts = async (ids: Id[], filter: Filter): Promise<Map<string, number>> => {
  if (!ids.length) return new Map();
  const rows: { _id: Id; n: number }[] = await Product.aggregate([
    { $match: { brandId: { $in: ids }, ...filter } },
    { $group: { _id: '$brandId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
};

// ---------- Response shapes ----------

const publicBrand = (b: BrandDoc, listed: number): PublicBrand => ({
  id: String(b._id),
  name: b.name,
  slug: b.slug,
  description: b.description,
  logo: b.logo?.secure_url ?? '',
  banner: b.banner?.secure_url ?? '',
  website: b.website,
  productCount: listed,
});

const withCounts = async (docs: BrandDoc[]) => {
  const counts = await countProducts(docs.map((b) => b._id), LISTED);
  return docs.map((b) => publicBrand(b, counts.get(String(b._id)) ?? 0));
};

const adminBrands = async (docs: BrandDoc[]): Promise<BeforeJson<AdminBrand>[]> => {
  const [brands, all] = await Promise.all([withCounts(docs), countProducts(docs.map((b) => b._id), {})]);
  return docs.map((b, i) => ({
    ...brands[i],
    isActive: b.isActive,
    totalProductCount: all.get(String(b._id)) ?? 0,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  }));
};

const option = (b: BrandDoc): BrandOption => ({
  id: String(b._id),
  name: b.name,
  slug: b.slug,
  logo: b.logo?.secure_url ?? '',
  isActive: b.isActive,
});

// ---------- Reading ----------

const named = (search: string): Filter => (search ? { nameKey: new RegExp(escapeRegex(brandKey(search))) } : {});

const findPage = async (filter: Filter, paging: { page: number; limit: number }) => {
  const [docs, total] = await Promise.all([
    Brand.find(filter).sort({ nameKey: 1 }).skip(skipFor(paging)).limit(paging.limit).lean<BrandDoc[]>(),
    Brand.countDocuments(filter),
  ]);
  return { docs, total, page: paging.page, pages: Math.max(1, Math.ceil(total / paging.limit)) };
};

/** One page of the active brands, by name. */
export const listActiveBrands = async (q: { search: string; page: number; limit: number }) => {
  const { docs, ...meta } = await findPage({ isActive: true, ...named(q.search) }, q);
  return { brands: await withCounts(docs), ...meta, limit: q.limit };
};

/** Active brands to choose from: names that start with what was typed come first. */
export const searchActiveBrands = async (text: string, limit: number) => {
  const key = brandKey(text);
  const find = (filter: Filter, n: number) => Brand.find({ isActive: true, ...filter }).sort({ nameKey: 1 }).limit(n).lean<BrandDoc[]>();
  if (!key) return (await find({}, limit)).map(option);
  const starts = new RegExp(`^${escapeRegex(key)}`);
  const first = await find({ nameKey: starts }, limit);
  const rest = first.length < limit ? await find({ $and: [named(text), { nameKey: { $not: starts } }] }, limit - first.length) : [];
  return [...first, ...rest].map(option);
};

/** The active brand at an address, or null: for customers an inactive one doesn't exist. */
export const findActiveBrand = (slug: string) => Brand.findOne({ slug, isActive: true }).lean<BrandDoc>();

export const brandDetails = async (brand: BrandDoc) => (await withCounts([brand]))[0];

/** What a product's page links to. null: no brand, or an inactive one. */
export const brandPageOf = async (brandId: unknown): Promise<ProductBrand | null> => {
  if (!brandId) return null;
  const brand = await Brand.findOne({ _id: brandId, isActive: true }).select('name slug logo').lean<BrandDoc>();
  return brand && { name: brand.name, slug: brand.slug, logo: brand.logo?.secure_url ?? '' };
};

/** The brands of the listed products, most products first. Inactive brands are left out. */
export const brandsInShop = async () => {
  const rows: { name: string; brandId: Id | null; count: number }[] = await Product.aggregate([
    { $match: { ...LISTED, brand: { $nin: ['', null] } } },
    { $group: { _id: { name: '$brand', brandId: { $ifNull: ['$brandId', null] } }, count: { $sum: 1 } } },
    { $sort: { count: -1, '_id.name': 1 } },
    { $project: { _id: 0, name: '$_id.name', brandId: '$_id.brandId', count: 1 } },
  ]);
  const ids = rows.flatMap((r) => r.brandId ?? []);
  const brands = await Brand.find({ _id: { $in: ids } }).select('slug logo isActive').lean<BrandDoc[]>();
  const byId = new Map(brands.map((b) => [String(b._id), b]));
  return rows.flatMap(({ name, brandId, count }) => {
    const brand = brandId ? byId.get(String(brandId)) : undefined;
    if (brand && !brand.isActive) return [];
    return [{ name, count, slug: brand?.slug ?? null, logo: brand?.logo?.secure_url ?? '' }];
  });
};

export const listAdminBrands = async (q: { search: string; status: BrandStatusFilter; page: number; limit: number }) => {
  const filter = { ...named(q.search), ...(q.status !== 'all' && { isActive: q.status === 'active' }) };
  const [{ docs, ...meta }, active, all] = await Promise.all([
    findPage(filter, q),
    Brand.countDocuments({ ...named(q.search), isActive: true }),
    Brand.countDocuments(named(q.search)),
  ]);
  return { brands: await adminBrands(docs), ...meta, counts: { all, active, inactive: all - active } };
};

export const getAdminBrand = async (id: unknown) => {
  const brand = await Brand.findById(id).lean<BrandDoc>();
  return brand && (await adminBrands([brand]))[0];
};

// ---------- The brand of a product ----------

const NOT_IN_LIST = 'Choose a brand from the list';

export type BrandChoice = { error: string } | { error?: undefined; set: { brandId?: Id | null; brand?: string } };

/**
 * What to save on a product for the brand a request names, by id or by name. Nothing when the request
 * names none, or the one the product already has (an inactive brand stays on its products).
 * Sellers choose from the active brands. Admins may also use inactive ones, and names that aren't in the
 * list (imports): such a product is linked once a brand with that name is added.
 */
export const resolveProductBrand = async (
  { brandId, brand: name }: { brandId?: string | null; brand?: string },
  admin: boolean,
  current: { brandId?: unknown; brand?: string | null } = {},
): Promise<BrandChoice> => {
  // By id when there is one: the name is then not looked at.
  if (brandId === undefined) {
    if (name === undefined || (name && name === current.brand)) return { set: {} };
  } else if (brandId && brandId === String(current.brandId ?? '')) return { set: {} };
  if (brandId === null || (brandId === undefined && !name)) return { set: { brandId: null, brand: '' } };

  const found = await Brand.findOne(brandId ? { _id: brandId } : { nameKey: brandKey(name!) }).lean<BrandDoc>();
  if (found && (found.isActive || admin)) return { set: { brandId: found._id, brand: found.name } };
  if (!found && !brandId && admin) return { set: { brandId: null, brand: name } };
  return { error: NOT_IN_LIST };
};

// ---------- Keeping products in step ----------

const sameName = (name: string) => new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i');

/** Products that only carry the brand's name as text now belong to it. How many there were. */
export const linkProductsByName = async (brand: { _id: Id; name: string }) => {
  const { modifiedCount } = await Product.updateMany(
    { brandId: null, brand: sameName(brand.name) },
    { $set: { brandId: brand._id, brand: brand.name } },
    { timestamps: false },
  );
  if (modifiedCount) clearRecommendationCache();
  if (modifiedCount) reembed({ brandId: brand._id });
  return modifiedCount;
};

/** After a rename: the new name on its products. */
export const renameOnProducts = async (brand: { _id: Id; name: string }) => {
  await Product.updateMany({ brandId: brand._id }, { $set: { brand: brand.name } }, { timestamps: false });
  clearRecommendationCache();
  reembed({ brandId: brand._id });
};

/** Gives every product of a brand another one, or none. How many there were. */
export const moveProducts = async (from: Id, to: { _id: Id; name: string } | null) => {
  const moved = await Product.find({ brandId: from }).distinct('_id');
  const { modifiedCount } = await Product.updateMany(
    { brandId: from },
    { $set: { brandId: to?._id ?? null, brand: to?.name ?? '' } },
    { timestamps: false },
  );
  clearRecommendationCache();
  if (moved.length) reembed({ _id: { $in: moved } });
  return modifiedCount;
};

// ---------- Slugs ----------

/** A free slug from the name: "samsung", else "samsung-2"... */
export const freeBrandSlug = async (name: string) => {
  const base = slugFromName(name) || 'brand';
  const short = base.slice(0, 74).replace(/-+$/, '');
  const similar = await Brand.find({ slug: new RegExp(`^${escapeRegex(short)}`) }).select('slug').lean<BrandDoc[]>();
  const used = new Set([...RESERVED_SLUGS, ...similar.map((b) => b.slug)]);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${short}-${n}`)) n += 1;
  return `${short}-${n}`;
};

// ---------- Products whose brand isn't in the list yet ----------

/** The brand names on products that aren't linked to a brand, in one spelling each (the most used). */
export const unlinkedBrandNames = async () => {
  const rows: { _id: string; count: number }[] = await Product.aggregate([
    { $match: { brandId: null, brand: { $nin: ['', null] } } },
    { $group: { _id: '$brand', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  const names = new Map<string, { name: string; products: number }>();
  for (const { _id, count } of rows) {
    const key = brandKey(_id);
    if (!key) continue;
    const known = names.get(key);
    if (known) known.products += count;
    else names.set(key, { name: _id.trim().replace(/\s+/g, ' '), products: count });
  }
  return [...names.values()];
};

/** Adds an active brand for each of those names and links the products. Safe to run again. */
export const createBrandsFromProducts = async () => {
  let created = 0;
  let linked = 0;
  for (const { name } of await unlinkedBrandNames()) {
    const nameKey = brandKey(name);
    let brand = await Brand.findOne({ nameKey }).lean<BrandDoc>();
    if (!brand) {
      brand = (await Brand.create({ name, nameKey, slug: await freeBrandSlug(name) })).toObject() as BrandDoc;
      created += 1;
    }
    linked += await linkProductsByName(brand);
  }
  return { created, linked };
};
