import type { CampaignDiscountType, CampaignType, ProductCampaign } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { runsAt } from '../models/Campaign.ts';
import CampaignProduct from '../models/CampaignProduct.ts';
import CampaignPurchase from '../models/CampaignPurchase.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { intFromEnv } from '../utils/otp.ts';

// Campaign prices (docs/CAMPAIGNS.md). A product's own price is never changed: while a campaign runs, its
// price is worked out from the product's selling price at that moment, by the server's clock.
//
//   • What customers see (product cards, product pages, lists): from a price list kept in memory for
//     CAMPAIGN_CACHE_SECONDS. Every entry carries its window, so a price is never shown before the start or
//     after the end, even from an old copy. Admin changes clear it at once.
//   • What customers pay: worked out again from the database when the order is placed, and the campaign stock
//     and the limit per customer are taken with conditional updates, so nothing can be oversold.

type Id = mongoose.Types.ObjectId;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The campaign price of a product that sells for `sellingPrice` now. Never below 0. */
export const campaignPriceOf = (sellingPrice: number, type: CampaignDiscountType, value: number) => {
  const raw = type === 'percentage' ? sellingPrice * (1 - value / 100) : type === 'fixed_amount' ? sellingPrice - value : value;
  return round2(Math.max(0, raw));
};

/** % off, as shown to customers. */
export const percentOff = (regular: number, price: number) => (regular > 0 && price < regular ? Math.round(((regular - price) / regular) * 100) : 0);

/** One product of a running or coming campaign, as prices are worked out from it. */
export interface CampaignEntry {
  campaignProductId: string;
  campaignId: string;
  slug: string;
  name: string;
  type: CampaignType;
  startAt: Date;
  endAt: Date;
  discountType: CampaignDiscountType;
  discountValue: number;
  allocated: number | null;
  sold: number;
  maxPerCustomer: number | null;
}

/**
 * The campaign of a product with this selling price and stock at `now`, or null: outside its window, or a
 * "discount" that wouldn't make it cheaper (the product's price was lowered below it since).
 */
export const campaignFor = (entry: CampaignEntry | undefined, product: { price: number; stock: number }, now = new Date()): BeforeJson<ProductCampaign> | null => {
  if (!entry || entry.startAt > now || entry.endAt <= now) return null;
  const price = campaignPriceOf(product.price, entry.discountType, entry.discountValue);
  if (!(price < product.price)) return null;
  const remaining = entry.allocated === null ? null : Math.max(0, Math.min(entry.allocated - entry.sold, product.stock));
  return {
    id: entry.campaignId,
    slug: entry.slug,
    name: entry.name,
    type: entry.type,
    price,
    regularPrice: product.price,
    discount: percentOff(product.price, price),
    endsAt: entry.endAt,
    allocated: entry.allocated,
    remaining,
    soldOut: remaining !== null && remaining <= 0,
    maxPerCustomer: entry.maxPerCustomer,
  };
};

interface ProductPrices {
  price: number;
  oldPrice?: number;
  discount?: number;
  stock: number;
}

/** The product with its campaign: price and oldPrice become the campaign and regular price while it has stock. */
export const applyCampaign = <P extends ProductPrices>(product: P, campaign: BeforeJson<ProductCampaign> | null) => {
  if (!campaign) return product;
  if (campaign.soldOut) return { ...product, campaign };
  return { ...product, price: campaign.price, oldPrice: campaign.regularPrice, discount: campaign.discount, campaign };
};

// ---------- The price list customers see ----------

const cacheMs = () => intFromEnv('CAMPAIGN_CACHE_SECONDS', 15, 0, 600) * 1000;

interface PopulatedCampaign {
  _id: Id;
  name: string;
  slug: string;
  campaignType: CampaignType;
  status: string;
  isDeleted?: boolean;
}

interface EntryDoc {
  _id: Id;
  campaign: Id | PopulatedCampaign | null;
  product: Id;
  discountType: CampaignDiscountType;
  discountValue: number;
  allocatedStock?: number | null;
  soldQuantity: number;
  maxPerCustomer?: number | null;
  startAt: Date;
  endAt: Date;
}

const entryOf = (doc: EntryDoc): CampaignEntry | null => {
  const c = doc.campaign as PopulatedCampaign | null;
  if (!c || c.isDeleted || !('name' in c)) return null;
  return {
    campaignProductId: String(doc._id),
    campaignId: String(c._id),
    slug: c.slug,
    name: c.name,
    type: c.campaignType,
    startAt: doc.startAt,
    endAt: doc.endAt,
    discountType: doc.discountType,
    discountValue: doc.discountValue,
    allocated: doc.allocatedStock ?? null,
    sold: doc.soldQuantity,
    maxPerCustomer: doc.maxPerCustomer ?? null,
  };
};

const CAMPAIGN_FIELDS = 'name slug campaignType status startAt endAt isDeleted';

let book: { at: number; byProduct: Map<string, CampaignEntry[]> } = { at: 0, byProduct: new Map() };
let loading: Promise<void> | null = null;

const loadBook = async () => {
  const docs = (await CampaignProduct.find({ live: true, endAt: { $gt: new Date() } })
    .populate('campaign', CAMPAIGN_FIELDS)
    .lean()) as unknown as EntryDoc[];
  const byProduct = new Map<string, CampaignEntry[]>();
  for (const doc of docs) {
    const entry = entryOf(doc);
    if (!entry) continue;
    const key = String(doc.product);
    byProduct.set(key, [...(byProduct.get(key) ?? []), entry]);
  }
  book = { at: Date.now(), byProduct };
};

/** Loads the price list again when it is older than CAMPAIGN_CACHE_SECONDS. One load at a time. */
export const freshCampaignPrices = async () => {
  if (Date.now() - book.at < cacheMs() && book.at) return;
  loading ??= loadBook().finally(() => {
    loading = null;
  });
  await loading;
};

/** After a campaign changed or units were sold: the next request loads the list again. */
export const clearCampaignPrices = () => {
  book = { ...book, at: 0 };
};

/** Express middleware: the customer-facing product replies of this request use a fresh price list. */
export const campaignPricesMiddleware = (_req: unknown, _res: unknown, next: (err?: unknown) => void) => {
  freshCampaignPrices().then(() => next(), (err) => {
    // Without the list products show their regular prices; checkout still works the prices out itself.
    console.error('[campaigns] price list not loaded:', (err as Error).message);
    next();
  });
};

/** The product's campaign right now, from the price list. */
export const listedCampaignOf = (productId: string, product: { price: number; stock: number }, now = new Date()) => {
  const entries = book.byProduct.get(productId);
  if (!entries) return null;
  for (const entry of entries) {
    const campaign = campaignFor(entry, product, now);
    if (campaign) return campaign;
  }
  return null;
};

type ShopProduct = ReturnType<typeof productJson> & { campaign?: BeforeJson<ProductCampaign> | null };

/** A product as customers get it: with its campaign price while one runs. Not for admin or seller pages. */
export const shopProductJson = (doc: Parameters<typeof productJson>[0]): ShopProduct => {
  const json = productJson(doc);
  return applyCampaign(json, listedCampaignOf(String(json._id ?? json.id), json));
};

/** The same for a product that is already JSON. */
export const withCampaign = <P extends ProductPrices & { id?: string; _id?: unknown }>(product: P) =>
  applyCampaign(product, listedCampaignOf(String(product._id ?? product.id), product));

// ---------- What customers pay ----------

/** A campaign that applies to a product now, read from the database. */
export interface LiveLine extends CampaignEntry {
  campaignDbId: Id;
  campaignProductDbId: Id;
}

/** The running campaigns of these products, straight from the database (checkout, cart prices, coupons). */
export const liveCampaignLines = async (productIds: (Id | string)[], now = new Date()): Promise<Map<string, LiveLine>> => {
  if (!productIds.length) return new Map();
  const docs = (await CampaignProduct.find({ product: { $in: productIds }, live: true, startAt: { $lte: now }, endAt: { $gt: now } })
    .populate('campaign', CAMPAIGN_FIELDS)
    .lean()) as unknown as (EntryDoc & { campaign: (PopulatedCampaign & { startAt: Date; endAt: Date }) | null })[];
  const lines = new Map<string, LiveLine>();
  for (const doc of docs) {
    const c = doc.campaign;
    // The copy on the product entry says live: the campaign itself must agree (paused a moment ago?).
    if (!c || !runsAt({ status: c.status as never, startAt: c.startAt, endAt: c.endAt }, now)) continue;
    const entry = entryOf(doc);
    if (entry) lines.set(String(doc.product), { ...entry, campaignDbId: c._id, campaignProductDbId: doc._id });
  }
  return lines;
};

/** How many more units this account may buy at the campaign price: null without a limit. */
export const allowancesOf = async (userId: string | undefined, lines: LiveLine[]) => {
  const limited = lines.filter((l) => l.maxPerCustomer !== null);
  const allowance = new Map<string, number>();
  if (!limited.length) return allowance;
  const bought = userId
    ? await CampaignPurchase.find({ user: userId, campaignProduct: { $in: limited.map((l) => l.campaignProductDbId) } }).lean()
    : [];
  const byLine = new Map(bought.map((b) => [String(b.campaignProduct), b.quantity]));
  for (const l of limited) allowance.set(l.campaignProductId, Math.max(0, l.maxPerCustomer! - (byLine.get(l.campaignProductId) ?? 0)));
  return allowance;
};

/** Units taken at a campaign price for one order line, to give back if the order fails. */
export interface CampaignHold {
  campaignProduct: Id;
  quantity: number;
}

export type HoldProblem = { kind: 'stock'; remaining: number } | { kind: 'limit'; allowance: number };

/**
 * Takes `quantity` units of the campaign stock, and of the account's allowance, in two conditional updates:
 * two orders at the same moment can never take more than there is. Either both are taken or neither.
 */
export const holdCampaignUnits = async (line: LiveLine, userId: string, quantity: number, now = new Date()): Promise<HoldProblem | null> => {
  if (line.maxPerCustomer !== null && quantity > line.maxPerCustomer) {
    const [allowance] = (await allowancesOf(userId, [line])).values();
    return { kind: 'limit', allowance: allowance ?? 0 };
  }
  const taken = await CampaignProduct.updateOne(
    {
      _id: line.campaignProductDbId,
      live: true,
      startAt: { $lte: now },
      endAt: { $gt: now },
      $or: [{ allocatedStock: null }, { $expr: { $lte: [{ $add: ['$soldQuantity', quantity] }, '$allocatedStock'] } }],
    },
    { $inc: { soldQuantity: quantity } },
  );
  if (!taken.modifiedCount) {
    const now2 = await CampaignProduct.findById(line.campaignProductDbId).select('allocatedStock soldQuantity').lean();
    return { kind: 'stock', remaining: now2?.allocatedStock == null ? 0 : Math.max(0, now2.allocatedStock - now2.soldQuantity) };
  }
  try {
    await CampaignPurchase.updateOne(
      {
        campaignProduct: line.campaignProductDbId,
        user: userId,
        ...(line.maxPerCustomer !== null && { quantity: { $lte: line.maxPerCustomer - quantity } }),
      },
      { $inc: { quantity } },
      { upsert: true },
    );
    return null;
  } catch (err) {
    // The account's count is there and too high: the upsert tried to add a second one.
    await CampaignProduct.updateOne({ _id: line.campaignProductDbId }, { $inc: { soldQuantity: -quantity } });
    if ((err as { code?: number }).code !== 11000) throw err;
    const [allowance] = (await allowancesOf(userId, [line])).values();
    return { kind: 'limit', allowance: allowance ?? 0 };
  }
};

/** Gives back units taken for an order that wasn't placed after all, or that were cancelled. */
export const releaseCampaignUnits = async (userId: Id | string, holds: CampaignHold[], session?: mongoose.ClientSession) => {
  for (const { campaignProduct, quantity } of holds) {
    if (!(quantity > 0)) continue;
    await CampaignProduct.updateOne({ _id: campaignProduct, soldQuantity: { $gte: quantity } }, { $inc: { soldQuantity: -quantity } }, { session });
    await CampaignPurchase.updateOne({ campaignProduct, user: userId, quantity: { $gte: quantity } }, { $inc: { quantity: -quantity } }, { session });
  }
  if (holds.length) clearCampaignPrices();
};

export interface PriceNow {
  price: number;
  regularPrice: number;
  campaign: BeforeJson<ProductCampaign> | null;
  /** How many more this account may buy at the campaign price; null: no limit, or not signed in. */
  allowance: number | null;
}

/**
 * What these products cost this account now, from the database: the campaign price while its campaign runs,
 * has units left and the account is still allowed some; otherwise the regular price. Placing the order checks
 * it all once more and takes the units.
 */
export const currentPrices = async (products: { _id: Id; price: number; stock: number }[], userId?: string, now = new Date()) => {
  const lines = await liveCampaignLines(products.map((p) => p._id), now);
  const allowances = await allowancesOf(userId, [...lines.values()]);
  const prices = new Map<string, PriceNow>();
  for (const product of products) {
    const key = String(product._id);
    const line = lines.get(key);
    const campaign = campaignFor(line, product, now);
    const allowance = line && line.maxPerCustomer !== null && userId ? (allowances.get(line.campaignProductId) ?? 0) : null;
    const usable = campaign && !campaign.soldOut && allowance !== 0;
    prices.set(key, { price: usable ? campaign.price : product.price, regularPrice: product.price, campaign, allowance });
  }
  return prices;
};
