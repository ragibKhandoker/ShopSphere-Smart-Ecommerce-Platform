import type {
  AdminCampaign,
  AdminCampaignDetails,
  AdminCampaignProduct,
  AdminCampaignQuery,
  ApiErrorCode,
  CampaignDiscountType,
  CampaignPerformance,
  CampaignProductOption,
  CampaignProductSort,
  CampaignProductView,
  CampaignStatus,
  CampaignSummary,
  CampaignType,
  PublicCampaign,
} from '@shopsphere/shared';
import crypto from 'node:crypto';
import mongoose, { type PipelineStage } from 'mongoose';
import Campaign, { FINAL_STATUSES, HISTORY_KEPT, LIVE_STATUSES, MAX_CAMPAIGN_DAYS, statusAt } from '../models/Campaign.ts';
import CampaignProduct, { MAX_PERCENT } from '../models/CampaignProduct.ts';
import Order, { unitsLeft } from '../models/Order.ts';
import Product, { LISTED, LIVE, slugify } from '../models/Product.js';
import { ProductEngagement } from '../models/ProductEngagement.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { DAY_MS, dayOf } from '../utils/days.ts';
import { productJson } from '../utils/modelJson.ts';
import { intFromEnv } from '../utils/otp.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { applyCampaign, campaignFor, campaignPriceOf, clearCampaignPrices, percentOff, type CampaignEntry } from './campaignPricing.ts';
import { escapeRegex } from './productListing.ts';

// Flash sales and campaigns (docs/CAMPAIGNS.md): what admins plan and change, and what customers see.
// Prices are in services/campaignPricing.ts, the schedule in services/campaignScheduler.ts.

type Id = mongoose.Types.ObjectId;

export interface CampaignProblem {
  status: number;
  code: ApiErrorCode;
  message: string;
  errors?: Record<string, string>;
  productId?: string;
}

const problem = (status: number, code: ApiErrorCode, message: string, extra: Partial<CampaignProblem> = {}): { problem: CampaignProblem } => ({
  problem: { status, code, message, ...extra },
});
const fieldProblem = (field: string, message: string) => problem(400, 'VALIDATION_ERROR', message, { errors: { [field]: message } });

/** Per customer, at most this many: more is no limit. */
export const MAX_PER_CUSTOMER = 100;
/** A campaign runs at least this long. */
const MIN_RUN_MS = 60_000;

export interface CampaignProductInput {
  productId: string;
  discountType: CampaignDiscountType;
  discountValue: number;
  allocatedStock: number | null;
  maxPerCustomer: number | null;
}

export interface CampaignInput {
  name: string;
  description: string;
  bannerImage?: string;
  type: CampaignType;
  startAt: Date;
  endAt: Date;
  status: 'draft' | 'scheduled';
  products: CampaignProductInput[];
}

interface CampaignDoc {
  _id: Id;
  name: string;
  slug: string;
  description: string;
  bannerImage: string;
  bannerFile?: { public_id: string; provider: 'cloudinary' | 'local' };
  campaignType: CampaignType;
  startAt: Date;
  endAt: Date;
  status: CampaignStatus;
  productCount: number;
  createdBy: Id | { _id: Id; name?: string } | null;
  history: { status: CampaignStatus; at: Date; by?: Id | { _id: Id; name?: string } | null; note?: string }[];
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface LineDoc {
  _id: Id;
  campaign: Id;
  product: Id;
  discountType: CampaignDiscountType;
  discountValue: number;
  campaignPrice: number;
  regularPrice: number;
  allocatedStock: number | null;
  soldQuantity: number;
  maxPerCustomer: number | null;
  startAt: Date;
  endAt: Date;
  live: boolean;
}

interface ProductDoc {
  _id: Id;
  title: string;
  image?: string;
  brand: string;
  category: string;
  price: number;
  oldPrice?: number;
  stock: number;
  status?: string;
  isActive?: boolean;
  availability?: string;
}

// ---------- Caches ----------

const publicCacheMs = () => intFromEnv('CAMPAIGN_CACHE_SECONDS', 15, 0, 600) * 1000;
const STATS_MS = 60_000;

let publicList: { at: number; value: Promise<CampaignDoc[]> } | null = null;
let summaryCache: { at: number; value: Promise<{ revenue: number; orders: number }> } | null = null;

/** After any change to a campaign: prices, public pages and statistics are worked out again. */
export const campaignsChanged = () => {
  clearCampaignPrices();
  publicList = null;
  summaryCache = null;
};

// ---------- Statuses as database filters ----------

/** The same statuses as statusAt(), as a filter, so lists can be filtered before the scheduler has run. */
export const statusFilter = (status: CampaignStatus, now = new Date()): Record<string, unknown> => {
  const live = { $in: [...LIVE_STATUSES] };
  switch (status) {
    case 'active':
      return { status: live, startAt: { $lte: now }, endAt: { $gt: now } };
    case 'scheduled':
      return { status: live, startAt: { $gt: now }, endAt: { $gt: now } };
    case 'paused':
      return { status: 'paused', endAt: { $gt: now } };
    case 'completed':
      return { $or: [{ status: 'completed' }, { status: { $in: [...LIVE_STATUSES, 'paused'] }, endAt: { $lte: now } }] };
    default:
      return { status };
  }
};

// ---------- Checking what an admin sent ----------

const startedAt = (c: Pick<CampaignDoc, 'status' | 'startAt' | 'endAt'>, now: Date) => {
  const s = statusAt(c, now);
  return s === 'active' || s === 'paused';
};

const checkWindow = (input: CampaignInput, now: Date, existing?: CampaignDoc) => {
  if (existing && startedAt(existing, now) && Math.abs(input.startAt.getTime() - existing.startAt.getTime()) >= MIN_RUN_MS) {
    return fieldProblem('startAt', 'The campaign has already started, so its start canâ€™t change');
  }
  if (input.endAt.getTime() - input.startAt.getTime() < MIN_RUN_MS) return fieldProblem('endAt', 'The end must be after the start');
  if (input.endAt.getTime() - input.startAt.getTime() > MAX_CAMPAIGN_DAYS * DAY_MS) {
    return fieldProblem('endAt', `A campaign can run for at most ${MAX_CAMPAIGN_DAYS} days`);
  }
  const publishing = input.status === 'scheduled' || (existing && startedAt(existing, now));
  if (publishing && input.endAt <= now) return fieldProblem('endAt', 'The end has already passed: choose a later end');
  return null;
};

const productIssue = (input: CampaignProductInput, product: ProductDoc, sold: number): string | null => {
  const { discountType: type, discountValue: value } = input;
  const p = product.price;
  if (type === 'percentage' && !(value > 0 && value <= MAX_PERCENT)) return `The discount must be between 1% and ${MAX_PERCENT}%`;
  if (type === 'fixed_amount' && !(value > 0 && value < p)) return `The amount off must be more than à§³0 and less than the price (à§³${p})`;
  if (type === 'fixed_price' && !(value > 0 && value < p)) return `The campaign price must be more than à§³0 and less than the price (à§³${p})`;
  if (!(campaignPriceOf(p, type, value) > 0)) return 'The campaign price must be more than à§³0';
  if (input.allocatedStock !== null) {
    if (input.allocatedStock < sold) return `${sold} were already sold in this campaign: the campaign stock canâ€™t be lower`;
    if (input.allocatedStock - sold > product.stock) return `Only ${product.stock} in stock: the campaign stock canâ€™t be more`;
  }
  return null;
};

/** The products, checked: every one exists, can be sold, and gets a real discount. */
const checkProducts = async (inputs: CampaignProductInput[], existingLines: LineDoc[]) => {
  const ids = inputs.map((i) => i.productId);
  if (new Set(ids).size !== ids.length) return fieldProblem('products', 'A product is in the list twice');
  const docs = (await Product.find({ _id: { $in: ids } }).select('title image brand category price oldPrice stock status isActive availability').lean()) as unknown as ProductDoc[];
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const soldOf = new Map(existingLines.map((l) => [String(l.product), l.soldQuantity]));
  const errors: Record<string, string> = {};
  inputs.forEach((input, i) => {
    const product = byId.get(input.productId);
    const known = soldOf.has(input.productId);
    const live = product && product.isActive !== false && !['draft', 'archived'].includes(product.status ?? 'active');
    if (!product) errors[`products.${i}`] = 'This product no longer exists: remove it';
    else if (!live && !known) errors[`products.${i}`] = `â€œ${product.title}â€ isnâ€™t live in the shop`;
    else {
      const issue = productIssue(input, product, soldOf.get(input.productId) ?? 0);
      if (issue) errors[`products.${i}`] = `${product.title}: ${issue}`;
    }
  });
  // Units already sold stay part of the campaign's history.
  const kept = new Set(ids);
  const sold = existingLines.find((l) => l.soldQuantity > 0 && !kept.has(String(l.product)));
  if (sold) errors.products = 'A product that already sold in this campaign canâ€™t be removed';
  if (Object.keys(errors).length) {
    const first = Object.values(errors)[0];
    return problem(400, 'VALIDATION_ERROR', first, { errors });
  }
  return { byId };
};

/** Another campaign that would run at the same time with one of these products (drafts don't count). */
const findOverlap = async (productIds: string[], startAt: Date, endAt: Date, except: Id | null, now: Date) => {
  if (!productIds.length) return null;
  const lines = await CampaignProduct.find({
    product: { $in: productIds },
    ...(except && { campaign: { $ne: except } }),
    startAt: { $lt: endAt },
    endAt: { $gt: startAt },
  })
    .select('campaign product')
    .lean();
  if (!lines.length) return null;
  const others = await Campaign.find({
    _id: { $in: lines.map((l) => l.campaign) },
    isDeleted: false,
    status: { $in: [...LIVE_STATUSES, 'paused'] },
    endAt: { $gt: now },
  })
    .select('name')
    .lean();
  const other = others[0];
  if (!other) return null;
  const line = lines.find((l) => l.campaign.equals(other._id))!;
  return { productId: String(line.product), name: other.name };
};

const overlapProblem = async (productId: string, campaignName: string) => {
  const product = await Product.findById(productId).select('title').lean();
  return problem(409, 'CAMPAIGN_OVERLAP', `â€œ${product?.title ?? 'A product'}â€ is already in â€œ${campaignName}â€ at the same time`, { productId });
};

// ---------- Saving ----------

const newSlug = async (name: string, except?: Id) => {
  const base = slugify(name, 'campaign');
  const taken = await Campaign.exists({ slug: base, ...(except && { _id: { $ne: except } }) });
  return taken ? `${base}-${crypto.randomBytes(3).toString('hex')}` : base;
};

const isLive = (status: CampaignStatus) => (LIVE_STATUSES as readonly string[]).includes(status);

/** Writes the products of a campaign: new ones added, changed ones updated, removed ones (none sold) deleted. */
const saveLines = async (campaign: Pick<CampaignDoc, '_id' | 'startAt' | 'endAt' | 'status'>, inputs: CampaignProductInput[], byId: Map<string, ProductDoc>) => {
  const live = isLive(campaign.status);
  await CampaignProduct.deleteMany({ campaign: campaign._id, product: { $nin: inputs.map((i) => i.productId) }, soldQuantity: 0 });
  if (!inputs.length) return;
  await CampaignProduct.bulkWrite(
    inputs.map((input) => {
      const product = byId.get(input.productId)!;
      return {
        updateOne: {
          filter: { campaign: campaign._id, product: input.productId },
          update: {
            $set: {
              discountType: input.discountType,
              discountValue: input.discountValue,
              campaignPrice: campaignPriceOf(product.price, input.discountType, input.discountValue),
              regularPrice: product.price,
              allocatedStock: input.allocatedStock,
              maxPerCustomer: input.maxPerCustomer,
              startAt: campaign.startAt,
              endAt: campaign.endAt,
              live,
            },
            $setOnInsert: { soldQuantity: 0 },
          },
          upsert: true,
        },
      };
    }),
  );
};

/** The copies of the window and status on the campaign's products. */
export const syncLines = (campaign: Pick<CampaignDoc, '_id' | 'startAt' | 'endAt' | 'status'>) =>
  CampaignProduct.updateMany({ campaign: campaign._id }, { $set: { startAt: campaign.startAt, endAt: campaign.endAt, live: isLive(campaign.status) } });

const historyEntry = (status: CampaignStatus, by: string | null, note = '') => ({ status, at: new Date(), ...(by && { by }), note });

export const createCampaign = async (input: CampaignInput, adminId: string, now = new Date()) => {
  const bad = checkWindow(input, now);
  if (bad) return bad;
  const checked = await checkProducts(input.products, []);
  if ('problem' in checked) return checked;
  if (input.status === 'scheduled') {
    const overlap = await findOverlap(input.products.map((p) => p.productId), input.startAt, input.endAt, null, now);
    if (overlap) return overlapProblem(overlap.productId, overlap.name);
  }
  const _id = new mongoose.Types.ObjectId();
  const fields = {
    _id,
    name: input.name,
    slug: await newSlug(input.name),
    description: input.description,
    bannerImage: input.bannerImage ?? '',
    campaignType: input.type,
    startAt: input.startAt,
    endAt: input.endAt,
    status: input.status,
    productCount: input.products.length,
    createdBy: adminId,
    updatedBy: adminId,
    history: [historyEntry(input.status, adminId, 'Created')],
  };
  // Lines first: a campaign is never visible without its products.
  await saveLines({ _id, startAt: input.startAt, endAt: input.endAt, status: input.status }, input.products, checked.byId);
  try {
    await Campaign.create(fields);
  } catch (err) {
    await CampaignProduct.deleteMany({ campaign: _id });
    if ((err as { code?: number }).code !== 11000) throw err;
    await Campaign.create({ ...fields, slug: `${fields.slug}-${crypto.randomBytes(3).toString('hex')}` });
    await saveLines({ _id, startAt: input.startAt, endAt: input.endAt, status: input.status }, input.products, checked.byId);
  }
  campaignsChanged();
  return { id: String(_id) };
};

const loadCampaign = (id: string) => Campaign.findOne({ _id: id, isDeleted: false }).lean<CampaignDoc>();
const notFound = () => problem(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');

export const updateCampaign = async (id: string, input: CampaignInput, adminId: string, now = new Date()) => {
  const existing = await loadCampaign(id);
  if (!existing) return notFound();
  const current = statusAt(existing, now);
  if (FINAL_STATUSES.includes(current)) return problem(409, 'CAMPAIGN_LOCKED', `This campaign is ${current}: it canâ€™t be changed any more`);
  const started = startedAt(existing, now);
  if (started && input.status === 'draft') return fieldProblem('status', 'A campaign that has started canâ€™t go back to draft');

  const bad = checkWindow(input, now, existing);
  if (bad) return bad;
  const lines = (await CampaignProduct.find({ campaign: existing._id }).lean()) as unknown as LineDoc[];
  const checked = await checkProducts(input.products, lines);
  if ('problem' in checked) return checked;

  // Started: the status stays as the admin's actions left it (active or paused). Not yet: draft or scheduled.
  const status: CampaignStatus = started ? existing.status : input.status;
  const startAt = started ? existing.startAt : input.startAt;
  if (status !== 'draft') {
    const overlap = await findOverlap(input.products.map((p) => p.productId), startAt, input.endAt, existing._id, now);
    if (overlap) return overlapProblem(overlap.productId, overlap.name);
  }

  const set = {
    name: input.name,
    description: input.description,
    ...(input.bannerImage !== undefined && input.bannerImage !== existing.bannerImage && { bannerImage: input.bannerImage }),
    campaignType: input.type,
    startAt,
    endAt: input.endAt,
    status,
    productCount: input.products.length,
    updatedBy: adminId,
    ...(existing.status === 'draft' && input.name !== existing.name && { slug: await newSlug(input.name, existing._id) }),
  };
  const statusChanged = status !== existing.status;
  const saved = await Campaign.updateOne(
    { _id: existing._id, updatedAt: existing.updatedAt },
    {
      $set: set,
      ...(set.bannerImage !== undefined && existing.bannerFile && { $unset: { bannerFile: 1 } }),
      ...(statusChanged && { $push: { history: { $each: [historyEntry(status, adminId, status === 'scheduled' ? 'Published' : 'Moved back to draft')], $slice: -HISTORY_KEPT } } }),
    },
  );
  if (!saved.modifiedCount) return problem(409, 'EDIT_CONFLICT', 'Someone else changed this campaign a moment ago. Reload it and try again.');
  await saveLines({ _id: existing._id, startAt, endAt: input.endAt, status }, input.products, checked.byId);
  campaignsChanged();
  return { id, replacedBanner: set.bannerImage !== undefined ? existing.bannerFile && { ...existing.bannerFile, secure_url: existing.bannerImage } : undefined };
};

export type CampaignAction = 'pause' | 'resume' | 'cancel';

/** Pausing, resuming and cancelling. Each is one conditional update, so two admins can't do it twice. */
export const changeCampaignStatus = async (id: string, action: CampaignAction, adminId: string, note: string, now = new Date()) => {
  const c = await loadCampaign(id);
  if (!c) return notFound();
  const current = statusAt(c, now);
  let next: CampaignStatus;
  if (action === 'pause') {
    if (current !== 'active' && current !== 'scheduled') return problem(409, 'INVALID_TRANSITION', `Only active or scheduled campaigns can be paused (this one is ${current})`);
    next = 'paused';
  } else if (action === 'resume') {
    if (current !== 'paused') return problem(409, 'INVALID_TRANSITION', `Only paused campaigns can be resumed (this one is ${current})`);
    const lines = await CampaignProduct.find({ campaign: c._id }).select('product').lean();
    const overlap = await findOverlap(lines.map((l) => String(l.product)), c.startAt, c.endAt, c._id, now);
    if (overlap) return overlapProblem(overlap.productId, overlap.name);
    // Back to waiting for its start, or running if that has passed: statusAt decides.
    next = c.startAt <= now ? 'active' : 'scheduled';
  } else {
    if (FINAL_STATUSES.includes(current)) return problem(409, 'INVALID_TRANSITION', `This campaign is already ${current}`);
    next = 'cancelled';
  }
  const done = await Campaign.updateOne(
    { _id: c._id, status: c.status },
    { $set: { status: next, updatedBy: adminId }, $push: { history: { $each: [historyEntry(next, adminId, note || { pause: 'Paused', resume: 'Resumed', cancel: 'Cancelled' }[action])], $slice: -HISTORY_KEPT } } },
  );
  if (!done.modifiedCount) return problem(409, 'EDIT_CONFLICT', 'Someone else changed this campaign a moment ago. Reload it and try again.');
  await syncLines({ ...c, status: next });
  campaignsChanged();
  return { status: statusAt({ ...c, status: next }, now), name: c.name };
};

export const campaignHasOrders = async (id: Id) => Boolean(await Order.exists({ 'items.campaign.campaignId': id }));

/** Drafts and cancelled campaigns without orders. Kept in the database (isDeleted), out of every list. */
export const deleteCampaign = async (id: string, now = new Date()) => {
  const c = await loadCampaign(id);
  if (!c) return notFound();
  const current = statusAt(c, now);
  if (current !== 'draft' && current !== 'cancelled') return problem(409, 'CAMPAIGN_LOCKED', 'Only drafts and cancelled campaigns can be deleted. Cancel it first.');
  if (await campaignHasOrders(c._id)) return problem(409, 'CAMPAIGN_HAS_ORDERS', 'This campaign has orders, so it is kept for reports. It can stay cancelled.');
  await Campaign.updateOne({ _id: c._id }, { $set: { isDeleted: true } });
  await CampaignProduct.deleteMany({ campaign: c._id });
  campaignsChanged();
  return { name: c.name, banner: c.bannerFile ? { ...c.bannerFile, secure_url: c.bannerImage } : null };
};

/** A banner that was uploaded here. Returns the one it replaces, to delete from storage. */
export const setCampaignBanner = async (id: string, image: { secure_url: string; public_id: string; provider: string }, adminId: string) => {
  const c = await loadCampaign(id);
  if (!c) return notFound();
  if (FINAL_STATUSES.includes(statusAt(c))) return problem(409, 'CAMPAIGN_LOCKED', 'This campaign canâ€™t be changed any more');
  await Campaign.updateOne(
    { _id: c._id },
    { $set: { bannerImage: image.secure_url, bannerFile: { public_id: image.public_id, provider: image.provider }, updatedBy: adminId } },
  );
  campaignsChanged();
  return { replaced: c.bannerFile ? { ...c.bannerFile, secure_url: c.bannerImage } : null };
};

// ---------- Admin pages ----------

const nameOf = (who: CampaignDoc['createdBy']) => (who && typeof who === 'object' && 'name' in who && who.name) || 'Admin';

const adminView = (c: CampaignDoc, hasOrders: boolean, now: Date): BeforeJson<AdminCampaign> => ({
  id: String(c._id),
  slug: c.slug,
  name: c.name,
  description: c.description ?? '',
  bannerImage: c.bannerImage ?? '',
  type: c.campaignType,
  status: statusAt(c, now),
  startAt: c.startAt,
  endAt: c.endAt,
  productCount: c.productCount ?? 0,
  createdBy: nameOf(c.createdBy),
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  hasOrders,
});

/** Units, revenue and orders of campaign lines that weren't cancelled. `match` narrows the orders. */
const salesPipeline = (match: Record<string, unknown>, lineMatch: Record<string, unknown>): PipelineStage[] => [
  { $match: { ...match, paymentStatus: { $ne: 'failed' }, status: { $ne: 'cancelled' } } },
  { $project: { status: 1, fulfillments: { seller: 1, status: 1 }, items: 1 } },
  { $unwind: '$items' },
  { $match: lineMatch },
  {
    $addFields: {
      part: {
        $first: {
          $filter: {
            input: { $ifNull: ['$fulfillments', []] },
            cond: { $eq: [{ $ifNull: ['$$this.seller', null] }, { $ifNull: ['$items.seller', null] }] },
          },
        },
      },
    },
  },
  { $match: { 'part.status': { $nin: ['cancelled', 'returned'] } } },
  { $addFields: { units: unitsLeft('$items') } },
  { $match: { units: { $gt: 0 } } },
];

/** Revenue and orders of every campaign, for the summary cards. Cached for a minute. */
const totals = () => {
  if (summaryCache && Date.now() - summaryCache.at < STATS_MS) return summaryCache.value;
  const value = Order.aggregate<{ revenue: number; orders: number }>([
    ...salesPipeline({ 'items.campaign.campaignId': { $exists: true } }, { 'items.campaign.campaignId': { $exists: true } }),
    { $group: { _id: '$_id', revenue: { $sum: { $multiply: ['$units', '$items.price'] } } } },
    { $group: { _id: null, revenue: { $sum: '$revenue' }, orders: { $sum: 1 } } },
  ]).then(([row]) => ({ revenue: Math.round((row?.revenue ?? 0) * 100) / 100, orders: row?.orders ?? 0 }));
  summaryCache = { at: Date.now(), value };
  value.catch(() => (summaryCache = null));
  return value;
};

export const campaignSummary = async (now = new Date()): Promise<CampaignSummary> => {
  const base = { isDeleted: false };
  const [total, active, scheduled, completed, money] = await Promise.all([
    Campaign.countDocuments(base),
    Campaign.countDocuments({ ...base, ...statusFilter('active', now) }),
    Campaign.countDocuments({ ...base, ...statusFilter('scheduled', now) }),
    Campaign.countDocuments({ ...base, ...statusFilter('completed', now) }),
    totals(),
  ]);
  return { total, active, scheduled, completed, ...money };
};

export const adminCampaigns = async ({ status, type, search, page, limit }: Required<AdminCampaignQuery> & { page: number; limit: number }, now = new Date()) => {
  const filter: Record<string, unknown> = {
    isDeleted: false,
    ...(status !== 'all' && statusFilter(status, now)),
    ...(type !== 'all' && { campaignType: type }),
  };
  if (search) {
    const text = new RegExp(escapeRegex(search), 'i');
    const or = [{ name: text }, { slug: text }];
    if (filter.$or) filter.$and = [{ $or: filter.$or }, { $or: or }];
    else filter.$or = or;
    if (filter.$and) delete filter.$or;
  }
  const [docs, total, summary] = await Promise.all([
    Campaign.find(filter).sort({ startAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('createdBy', 'name').lean<CampaignDoc[]>(),
    Campaign.countDocuments(filter),
    campaignSummary(now),
  ]);
  const withOrders = new Set(
    (await Order.distinct('items.campaign.campaignId', { 'items.campaign.campaignId': { $in: docs.map((d) => d._id) } })).map(String),
  );
  return {
    campaigns: docs.map((d) => adminView(d, withOrders.has(String(d._id)), now)),
    summary,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
};

const performanceOf = async (c: CampaignDoc, lines: LineDoc[], now: Date): Promise<CampaignPerformance> => {
  const [sales] = await Order.aggregate<{ units: number; revenue: number; orders: number }>([
    ...salesPipeline({ 'items.campaign.campaignId': c._id }, { 'items.campaign.campaignId': c._id }),
    { $group: { _id: '$_id', units: { $sum: '$units' }, revenue: { $sum: { $multiply: ['$units', '$items.price'] } } } },
    { $group: { _id: null, units: { $sum: '$units' }, revenue: { $sum: '$revenue' }, orders: { $sum: 1 } } },
  ]);
  const limited = lines.filter((l) => l.allocatedStock !== null);
  const allocated = limited.reduce((n, l) => n + (l.allocatedStock ?? 0), 0);
  const sold = limited.reduce((n, l) => n + l.soldQuantity, 0);
  // Product page views of its products during the campaign (only counted with analytics consent).
  let views = 0;
  if (c.startAt <= now && lines.length) {
    const until = Math.min(now.getTime(), c.endAt.getTime());
    const [row] = await ProductEngagement.aggregate<{ views: number }>([
      { $match: { product: { $in: lines.map((l) => l.product) }, day: { $gte: dayOf(c.startAt.getTime()), $lte: dayOf(until) } } },
      { $group: { _id: null, views: { $sum: '$views' } } },
    ]);
    views = row?.views ?? 0;
  }
  const orders = sales?.orders ?? 0;
  return {
    orders,
    units: sales?.units ?? 0,
    revenue: Math.round((sales?.revenue ?? 0) * 100) / 100,
    sellThrough: allocated > 0 ? Math.round((sold / allocated) * 1000) / 10 : null,
    conversionRate: views > 0 ? Math.round((orders / views) * 1000) / 10 : null,
    views,
  };
};

const isOrderable = (p: ProductDoc | null) =>
  Boolean(p && p.isActive !== false && !['draft', 'archived'].includes(p.status ?? 'active') && !['coming_soon', 'discontinued'].includes(p.availability ?? 'available'));

export const adminCampaignDetails = async (id: string, now = new Date()): Promise<BeforeJson<AdminCampaignDetails> | null> => {
  const c = await Campaign.findOne({ _id: id, isDeleted: false }).populate('createdBy', 'name').populate('history.by', 'name').lean<CampaignDoc>();
  if (!c) return null;
  const lines = (await CampaignProduct.find({ campaign: c._id })
    .populate('product', 'title image brand category price oldPrice stock status isActive availability')
    .sort({ createdAt: 1, _id: 1 })
    .lean()) as unknown as (Omit<LineDoc, 'product'> & { product: ProductDoc | null })[];
  const plainLines = lines.map((l) => ({ ...l, product: l.product?._id ?? (l as unknown as { product: Id }).product })) as unknown as LineDoc[];
  const [hasOrders, performance] = await Promise.all([campaignHasOrders(c._id), performanceOf(c, plainLines, now)]);
  const products = lines.map((l): AdminCampaignProduct => {
    const p = l.product;
    const selling = p?.price ?? l.regularPrice;
    const price = campaignPriceOf(selling, l.discountType, l.discountValue);
    return {
      id: String(l._id),
      productId: p ? String(p._id) : '',
      title: p?.title ?? 'Deleted product',
      image: p?.image ?? '',
      brand: p?.brand ?? '',
      category: p?.category ?? '',
      sellingPrice: selling,
      oldPrice: p?.oldPrice && p.oldPrice > selling ? p.oldPrice : null,
      stock: p?.stock ?? 0,
      discountType: l.discountType,
      discountValue: l.discountValue,
      campaignPrice: price,
      discount: percentOff(selling, price),
      allocatedStock: l.allocatedStock ?? null,
      soldQuantity: l.soldQuantity,
      remaining: l.allocatedStock == null ? null : Math.max(0, l.allocatedStock - l.soldQuantity),
      maxPerCustomer: l.maxPerCustomer ?? null,
      unavailable: !isOrderable(p),
    };
  });
  return {
    ...adminView(c, hasOrders, now),
    products,
    history: [...c.history].reverse().map((h) => ({
      status: h.status,
      at: h.at as unknown as string,
      by: h.by ? nameOf(h.by as CampaignDoc['createdBy']) : 'System',
      note: h.note ?? '',
    })),
    performance,
  };
};

/** Products an admin can add: live ones, with whether another campaign already has them at that time. */
export const campaignProductOptions = async (
  { search, category, startAt, endAt, exclude, page, limit }: { search: string; category: string; startAt?: Date; endAt?: Date; exclude?: string; page: number; limit: number },
  now = new Date(),
) => {
  const filter: Record<string, unknown> = { ...LIVE, ...(category && { category }) };
  if (search) {
    const text = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: text }, { brand: text }, { sku: text }];
  }
  const [docs, total, categories] = await Promise.all([
    Product.find(filter).select('title image brand category price oldPrice stock').sort({ title: 1, _id: 1 }).skip(skipFor({ page, limit })).limit(limit).lean<ProductDoc[]>(),
    Product.countDocuments(filter),
    Product.distinct('category', LIVE),
  ]);
  const busy = new Map<string, string>();
  if (startAt && endAt && endAt > startAt && docs.length) {
    const lines = await CampaignProduct.find({
      product: { $in: docs.map((d) => d._id) },
      ...(exclude && mongoose.isValidObjectId(exclude) && { campaign: { $ne: exclude } }),
      startAt: { $lt: endAt },
      endAt: { $gt: startAt },
    })
      .populate('campaign', 'name status isDeleted endAt')
      .lean();
    for (const l of lines) {
      const c = l.campaign as unknown as { name: string; status: CampaignStatus; isDeleted: boolean; endAt: Date } | null;
      if (c && !c.isDeleted && [...LIVE_STATUSES, 'paused'].includes(c.status as never) && c.endAt > now) busy.set(String(l.product), c.name);
    }
  }
  const products = docs.map(
    (d): CampaignProductOption => ({
      id: String(d._id),
      title: d.title,
      image: d.image ?? '',
      brand: d.brand,
      category: d.category,
      sellingPrice: d.price,
      oldPrice: d.oldPrice && d.oldPrice > d.price ? d.oldPrice : null,
      stock: d.stock,
      busyIn: busy.get(String(d._id)) ?? null,
    }),
  );
  return { products, categories: (categories as string[]).sort(), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

// ---------- Customer pages ----------

/** Published campaigns that haven't ended, from a list kept for CAMPAIGN_CACHE_SECONDS. */
const openCampaigns = () => {
  if (publicList && Date.now() - publicList.at < publicCacheMs()) return publicList.value;
  const value = Campaign.find({ isDeleted: false, status: { $in: [...LIVE_STATUSES] }, endAt: { $gt: new Date() } })
    .select('name slug description bannerImage campaignType startAt endAt status productCount')
    .sort({ startAt: 1, _id: 1 })
    .lean<CampaignDoc[]>()
    .exec();
  publicList = { at: Date.now(), value };
  value.catch(() => (publicList = null));
  return value;
};

const maxDiscounts = async (ids: Id[]) => {
  if (!ids.length) return new Map<string, number>();
  const rows = await CampaignProduct.aggregate<{ _id: Id; best: number }>([
    { $match: { campaign: { $in: ids } } },
    {
      $group: {
        _id: '$campaign',
        best: { $max: { $cond: [{ $gt: ['$regularPrice', 0] }, { $divide: [{ $subtract: ['$regularPrice', '$campaignPrice'] }, '$regularPrice'] }, 0] } },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), Math.round(r.best * 100)]));
};

const publicView = (c: CampaignDoc, best: Map<string, number>, now: Date): BeforeJson<PublicCampaign> => ({
  id: String(c._id),
  slug: c.slug,
  name: c.name,
  description: c.description ?? '',
  bannerImage: c.bannerImage ?? '',
  type: c.campaignType,
  status: statusAt(c, now) === 'active' ? 'active' : 'scheduled',
  startAt: c.startAt,
  endAt: c.endAt,
  productCount: c.productCount ?? 0,
  maxDiscount: best.get(String(c._id)) ?? 0,
});

/** The running campaigns (soonest to end first) and the upcoming ones (soonest to start first). */
export const campaignOverview = async (now = new Date()) => {
  const open = (await openCampaigns()).filter((c) => c.endAt > now && c.productCount > 0);
  const best = await maxDiscounts(open.map((c) => c._id));
  const views = open.map((c) => publicView(c, best, now));
  return {
    active: views.filter((v) => v.status === 'active').sort((a, b) => +a.endAt - +b.endAt),
    upcoming: views.filter((v) => v.status === 'scheduled'),
  };
};

export const publicCampaign = async (slug: string, now = new Date()) => {
  const c = await Campaign.findOne({ slug, isDeleted: false, status: { $in: [...LIVE_STATUSES] }, endAt: { $gt: now } }).lean<CampaignDoc>();
  if (!c) return null;
  return { doc: c, view: publicView(c, await maxDiscounts([c._id]), now) };
};

const CARD_FIELDS = {
  title: 1, slug: 1, brand: 1, category: 1, categoryId: 1, price: 1, oldPrice: 1, rating: 1, reviews: 1, stock: 1, lowStockThreshold: 1,
  availability: 1, sold: 1, image: 1, isFlashSale: 1, flashSaleEndsAt: 1, isBestSeller: 1, isNewArrival: 1, isFeatured: 1, seller: 1, createdAt: 1, images: 1,
};

const SORTS: Record<CampaignProductSort, Record<string, 1 | -1>> = {
  discount: { off: -1, _id: 1 },
  price_asc: { priceNow: 1, _id: 1 },
  price_desc: { priceNow: -1, _id: 1 },
  ending_stock: { left: 1, _id: 1 },
  newest: { 'p.createdAt': -1, _id: 1 },
};

/** A campaign's products, page by page, with their campaign prices worked out from today's prices. */
export const publicCampaignProducts = async (
  c: CampaignDoc,
  { category, search, sort, page, limit }: { category: string; search: string; sort: CampaignProductSort; page: number; limit: number },
  now = new Date(),
) => {
  const priceNow = {
    $max: [
      0,
      {
        $switch: {
          branches: [
            { case: { $eq: ['$discountType', 'percentage'] }, then: { $multiply: ['$p.price', { $subtract: [1, { $divide: ['$discountValue', 100] }] }] } },
            { case: { $eq: ['$discountType', 'fixed_amount'] }, then: { $subtract: ['$p.price', '$discountValue'] } },
          ],
          default: '$discountValue',
        },
      },
    ],
  };
  const matchProduct: Record<string, unknown> = {
    ...(category && { 'p.category': category }),
    ...(search && { $or: [{ 'p.title': new RegExp(escapeRegex(search), 'i') }, { 'p.brand': new RegExp(escapeRegex(search), 'i') }] }),
  };
  const [result] = await CampaignProduct.aggregate<{ rows: (LineDoc & { p: Record<string, unknown> & ProductDoc })[]; total: { n: number }[]; categories: { _id: string; count: number }[] }>([
    { $match: { campaign: c._id } },
    {
      $lookup: {
        from: 'products',
        let: { id: '$product' },
        pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$id'] }, ...LISTED } }, { $project: CARD_FIELDS }],
        as: 'p',
      },
    },
    { $unwind: '$p' },
    { $addFields: { priceNow } },
    {
      $addFields: {
        off: { $cond: [{ $gt: ['$p.price', 0] }, { $divide: [{ $subtract: ['$p.price', '$priceNow'] }, '$p.price'] }, 0] },
        left: { $cond: [{ $eq: ['$allocatedStock', null] }, '$p.stock', { $subtract: ['$allocatedStock', '$soldQuantity'] }] },
      },
    },
    {
      $facet: {
        rows: [{ $match: matchProduct }, { $sort: SORTS[sort] }, { $skip: skipFor({ page, limit }) }, { $limit: limit }],
        total: [{ $match: matchProduct }, { $count: 'n' }],
        categories: [{ $group: { _id: '$p.category', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }],
      },
    },
  ]);
  const running = statusAt(c, now) === 'active';
  const products = result.rows.map((row): BeforeJson<CampaignProductView> => {
    const doc = Product.hydrate(row.p);
    const json = productJson(doc);
    const entry: CampaignEntry = {
      campaignProductId: String(row._id),
      campaignId: String(c._id),
      slug: c.slug,
      name: c.name,
      type: c.campaignType,
      startAt: c.startAt,
      endAt: c.endAt,
      discountType: row.discountType,
      discountValue: row.discountValue,
      allocated: row.allocatedStock ?? null,
      sold: row.soldQuantity,
      maxPerCustomer: row.maxPerCustomer ?? null,
    };
    // Upcoming: the price it will have, shown next to the regular price, which is what it costs until then.
    const preview = campaignFor({ ...entry, startAt: new Date(0) }, json, now);
    const product = running ? applyCampaign(json, campaignFor(entry, json, now)) : json;
    const campaignPrice = preview?.price ?? json.price;
    const remaining = row.allocatedStock == null ? null : Math.max(0, Math.min(row.allocatedStock - row.soldQuantity, json.stock));
    return {
      product: product as unknown as BeforeJson<CampaignProductView>['product'],
      campaignPrice,
      regularPrice: json.price,
      discount: percentOff(json.price, campaignPrice),
      allocated: row.allocatedStock ?? null,
      sold: row.soldQuantity,
      remaining,
      soldOut: (remaining !== null && remaining <= 0) || json.stock <= 0,
      maxPerCustomer: row.maxPerCustomer ?? null,
    };
  });
  const total = result.total[0]?.n ?? 0;
  return {
    products,
    categories: result.categories.map((x) => ({ slug: x._id, count: x.count })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
};
