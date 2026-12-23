// Odd-price detection (docs/PRICE_ANOMALY.md): is a listed price unusual for what is being sold?
//
// The price is compared with similar listed products, chosen as specifically as the data allows: the same brand and
// model, then the same category with the same specifications (128GB, 6.5 inch…), then the same category, then the
// main category above it. Products in another condition (used, refurbished) are never mixed in, nor the seller's own
// listings, nor listings already held or rejected for their price, and each seller counts at most a few times, so no
// seller can move the reference prices. Without enough comparable products the result is INSUFFICIENT_DATA and the
// listing is never held for its price.
//
// The statistics are robust (one very expensive product can't distort them): the median, the interquartile range
// (Tukey fences) and the median absolute deviation, all on log prices, since prices spread multiplicatively. Changes
// of a product's own price are measured too, against the previous price and the oldest price of the last days. The
// result is a 0-100 risk score with plain reasons. Every threshold is configurable (config/priceAnomaly.ts).

import type { PriceAnalysis, PriceAnalysisDetails, PriceAnomalyType, PriceComparisonLevel, PriceListingStatus, PriceRiskLevel, ProductCondition } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { priceAnomalyConfig, type PriceAnomalyConfig } from '../../config/priceAnomaly.ts';
import Brand, { brandKey } from '../../models/Brand.ts';
import PriceAnomaly, { OPEN_PRICE_STATUSES } from '../../models/PriceAnomaly.ts';
import Product, { LISTED } from '../../models/Product.js';
import ProductPriceHistory from '../../models/ProductPriceHistory.ts';
import { loadCategoryTree, subtree } from '../categoryTree.ts';

type Id = mongoose.Types.ObjectId | string;

export interface PriceAnalysisResult extends PriceAnalysis {
  details: PriceAnalysisDetails;
}

// ---------- Robust statistics ----------

/** The p-quantile (0-1) of sorted numbers, interpolated linearly. */
export const quantile = (sorted: readonly number[], p: number) => {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

export const median = (values: readonly number[]) => quantile([...values].sort((a, b) => a - b), 0.5);

/** Median absolute deviation from the median. */
export const mad = (values: readonly number[]) => {
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
};

export interface PriceStats {
  count: number;
  median: number;
  q1: number;
  q3: number;
  /** On log prices. */
  logMedian: number;
  logQ1: number;
  logQ3: number;
  logIqr: number;
  logMad: number;
}

export const priceStats = (prices: readonly number[]): PriceStats | null => {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (!valid.length) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const logs = sorted.map(Math.log);
  const logQ1 = quantile(logs, 0.25);
  const logQ3 = quantile(logs, 0.75);
  return {
    count: sorted.length,
    median: quantile(sorted, 0.5),
    q1: quantile(sorted, 0.25),
    q3: quantile(sorted, 0.75),
    logMedian: quantile(logs, 0.5),
    logQ1,
    logQ3,
    logIqr: logQ3 - logQ1,
    logMad: mad(logs),
  };
};

// ---------- What a listing is ----------

const CONDITION_WORDS: [ProductCondition, RegExp][] = [
  ['refurbished', /\b(refurb(ished)?|renewed|reconditioned)\b/i],
  ['used', /\b(used|second[\s-]?hand|pre[\s-]?owned|pre[\s-]?loved)\b/i],
];

/** New unless the title (or highlights) says used or refurbished. */
export const conditionOf = (text: string): ProductCondition => CONDITION_WORDS.find(([, re]) => re.test(text))?.[0] ?? 'new';

const UNITS: Record<string, string> = { tb: 'tb', gb: 'gb', mb: 'mb', mah: 'mah', mp: 'mp', hz: 'hz', inch: 'in', inches: 'in', '"': 'in', w: 'w', kg: 'kg', ml: 'ml', ltr: 'l', l: 'l', litre: 'l', liter: 'l' };
const SPEC_RE = /(\d+(?:\.\d+)?)\s?(tb|gb|mb|mah|mp|hz|inches|inch|"|w|kg|ml|ltr|litre|liter|l)(?![a-z])/gi;

/** Specifications written in the text: "8GB/128GB, 6.5 inch" → ['8gb', '128gb', '6.5in']. */
export const specsOf = (text: string) => {
  const out = new Set<string>();
  for (const m of text.toLowerCase().matchAll(SPEC_RE)) out.add(`${Number(m[1])}${UNITS[m[2]] ?? m[2]}`);
  return [...out];
};

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'new', 'original', 'genuine', 'official', 'edition', 'version', 'pro', 'max', 'plus', 'mini', 'lite', 'ultra', 'pack', 'set', 'combo', 'free', 'best', 'sale', 'offer', 'used', 'refurbished', 'renewed']);

/** The title's words without the brand, specifications and common words. */
export const titleTokens = (title: string, brand = '') => {
  const brandWords = new Set(brand.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const withoutSpecs = title.toLowerCase().replace(SPEC_RE, ' ');
  return [...new Set(withoutSpecs.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !brandWords.has(w)))];
};

const jaccard = (a: readonly string[], b: readonly string[]) => {
  if (!a.length || !b.length) return 0;
  const set = new Set(a);
  const shared = b.filter((x) => set.has(x)).length;
  return shared / (a.length + b.length - shared);
};

/** A model-looking word: letters and digits ("a54", "s23", "x1"), or a number of 2+ digits ("15", "2024"). */
const isModelToken = (w: string) => /\d/.test(w) && (/[a-z]/.test(w) || w.length >= 2);

// ---------- Comparable products ----------

export interface PoolItem {
  id: string;
  /** null: a ShopSphere product. */
  seller: string | null;
  price: number;
  categoryId: string;
  subcategory: string;
  brandKey: string;
  condition: ProductCondition;
  specs: string[];
  tokens: string[];
}

export interface PriceSubject {
  productId?: Id | null;
  sellerId?: Id | null;
  title: string;
  brand?: string;
  brandId?: Id | null;
  categoryId?: Id | null;
  /** The category's slug, when categoryId isn't known. */
  category?: string;
  subcategory?: string;
  highlights?: string[];
  price: number;
  oldPrice?: number | null;
  /** The saved price before this change; null for a new listing. */
  previousPrice?: number | null;
}

interface SubjectFacts {
  id: string;
  seller: string;
  brandKey: string;
  condition: ProductCondition;
  specs: string[];
  tokens: string[];
  subcategory: string;
}

const factsOf = (s: PriceSubject, resolvedBrandKey: string): SubjectFacts => {
  const text = [s.title, ...(s.highlights ?? [])].join(' \n ');
  return {
    id: s.productId ? String(s.productId) : '',
    seller: s.sellerId ? String(s.sellerId) : '',
    brandKey: resolvedBrandKey,
    condition: conditionOf(text),
    specs: specsOf(text),
    tokens: titleTokens(s.title, s.brand),
    subcategory: (s.subcategory ?? '').trim().toLowerCase(),
  };
};

/** At most `perSeller` products per seller (the pool is newest first); ShopSphere's own products all count. */
const capPerSeller = (items: PoolItem[], perSeller: number) => {
  const seen = new Map<string, number>();
  return items.filter((i) => {
    if (!i.seller) return true;
    const n = seen.get(i.seller) ?? 0;
    seen.set(i.seller, n + 1);
    return n < perSeller;
  });
};

export interface References {
  level: PriceComparisonLevel;
  prices: number[];
}

/**
 * The most specific set of comparable products with enough members. Pure: `leaf` is the listing's category pool,
 * `parent` the pool of the main category above it (or null when the category has none).
 */
export const selectReferences = (facts: SubjectFacts, leaf: PoolItem[], parent: PoolItem[] | null, cfg: PriceAnomalyConfig): References => {
  const eligible = (pool: PoolItem[]) => pool.filter((i) => i.condition === facts.condition && i.id !== facts.id && (!facts.seller || i.seller !== facts.seller));
  const enough = (items: PoolItem[], extra = 0) => {
    const capped = capPerSeller(items, cfg.maxPerSeller);
    return capped.length >= cfg.minComparables + extra ? capped : null;
  };
  const inLeaf = eligible(leaf);
  const sameSub = facts.subcategory ? inLeaf.filter((i) => i.subcategory === facts.subcategory) : inLeaf;
  const modelWords = facts.tokens.filter(isModelToken);

  const candidates: [PriceComparisonLevel, PoolItem[] | null][] = [
    [
      'brand_model',
      facts.brandKey
        ? enough(
            inLeaf.filter(
              (i) =>
                i.brandKey === facts.brandKey &&
                (modelWords.some((w) => i.tokens.includes(w)) || jaccard(facts.tokens, i.tokens) >= 0.5) &&
                (!facts.specs.length || !i.specs.length || facts.specs.some((s) => i.specs.includes(s))),
            ),
          )
        : null,
    ],
    ['subcategory_specs', facts.specs.length ? enough(sameSub.filter((i) => jaccard(facts.specs, i.specs) >= 0.5)) : null],
    ['subcategory', enough(sameSub)],
    ['category', parent ? enough(eligible(parent), 3) : null],
  ];
  for (const [level, items] of candidates) if (items) return { level, prices: items.map((i) => i.price) };
  return { level: 'none', prices: [] };
};

// ---------- Scoring ----------

export interface HistoryFacts {
  /** The price this change is measured against, besides previousPrice: the oldest price of the change window. */
  windowStartPrice: number | null;
  /** Price changes in the last 24 hours, this one included. */
  changesLast24h: number;
}

const LEVEL_WEIGHT: Record<PriceComparisonLevel, number> = { brand_model: 1, subcategory_specs: 0.95, subcategory: 0.9, category: 0.75, none: 0 };

export const riskLevelOf = (score: number, cfg: PriceAnomalyConfig): PriceRiskLevel =>
  score >= cfg.thresholds.critical ? 'CRITICAL' : score >= cfg.thresholds.high ? 'HIGH' : score >= cfg.thresholds.medium ? 'MEDIUM' : score >= cfg.thresholds.low ? 'LOW' : 'NORMAL';

export const taka = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;
const pct = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n)}%`;
const round1 = (n: number) => Math.round(n * 10) / 10;

const LEVEL_TEXT: Record<PriceComparisonLevel, string> = {
  brand_model: 'the same brand and model',
  subcategory_specs: 'the same category and specifications',
  subcategory: 'the same category',
  category: 'the wider category',
  none: '',
};

/** What happens to the listing at this level (the moderation rules apply the same policy). */
export const statusFor = (level: PriceRiskLevel, explained: boolean, cfg: PriceAnomalyConfig): PriceListingStatus =>
  level === 'HIGH' || level === 'CRITICAL' ? 'PENDING_PRICE_REVIEW' : level === 'MEDIUM' && !(explained && cfg.allowMediumWithExplanation) ? 'FLAGGED' : 'APPROVED';

/** The risk of a price, from the comparable prices and the product's price history. Pure. */
export const scorePrice = (
  subject: Pick<PriceSubject, 'price' | 'oldPrice' | 'previousPrice'> & { explained?: boolean },
  refs: References,
  history: HistoryFacts,
  facts: Pick<SubjectFacts, 'condition' | 'specs'>,
  cfg: PriceAnomalyConfig = priceAnomalyConfig(),
): PriceAnalysisResult => {
  const price = Number(subject.price);
  const previous = subject.previousPrice && subject.previousPrice > 0 && subject.previousPrice !== price ? subject.previousPrice : null;
  const baseDetails: PriceAnalysisDetails = {
    comparisonLevel: refs.level,
    comparableCount: refs.prices.length,
    condition: facts.condition,
    specs: facts.specs,
    robustZ: null,
    outsideIqr: false,
    extremeOutlier: false,
    priceChangesLast24h: history.changesLast24h,
    promotion: false,
  };

  if (!Number.isFinite(price) || price <= 0 || price > cfg.maxPrice) {
    return {
      riskScore: 100,
      riskLevel: 'CRITICAL',
      anomalyType: 'INVALID_PRICE',
      status: 'PENDING_PRICE_REVIEW',
      listedPrice: Number.isFinite(price) ? price : 0,
      referenceMedianPrice: null,
      typicalRange: null,
      deviationPercentage: null,
      priceChangePercentage: null,
      previousPrice: previous,
      confidence: 1,
      message: price > cfg.maxPrice ? `The price is above the highest price allowed (${taka(cfg.maxPrice)}). Check it before publishing.` : 'Enter a price above ৳0.',
      reasons: [price > cfg.maxPrice ? 'The price is above the highest price allowed.' : 'The price must be above ৳0.'],
      explanationRecommended: false,
      details: baseDetails,
    };
  }

  const reasons: string[] = [];
  const stats = priceStats(refs.prices);
  let comparisonPoints = 0;
  let confidence = 0;
  let deviation: number | null = null;
  let direction: 'low' | 'high' | null = null;
  const details = { ...baseDetails };

  if (stats && refs.level !== 'none') {
    const logPrice = Math.log(price);
    const logRatio = logPrice - stats.logMedian;
    deviation = round1((price / stats.median - 1) * 100);
    direction = logRatio < 0 ? 'low' : 'high';
    const devPoints = Math.min(cfg.deviationMax, cfg.deviationScale * Math.abs(logRatio));
    const fence = cfg.iqrK * stats.logIqr;
    const outsideIqr = stats.logIqr > 0 ? logPrice < stats.logQ1 - fence || logPrice > stats.logQ3 + fence : Math.abs(logRatio) > 0.25;
    const extremeIqr = stats.logIqr > 0 ? logPrice < stats.logQ1 - 2 * fence || logPrice > stats.logQ3 + 2 * fence : Math.abs(logRatio) > 0.7;
    // Robust z: 0.6745 makes the MAD comparable to a standard deviation. Equal prices (MAD 0): fall back to the IQR.
    const spread = stats.logMad > 0 ? stats.logMad : stats.logIqr / 1.349;
    const robustZ = spread > 0 ? (0.6745 * logRatio) / spread : null;
    const extreme = extremeIqr || (robustZ !== null && Math.abs(robustZ) > cfg.madZ);
    const outlierPoints = extreme ? cfg.extremeOutlierPoints : outsideIqr ? cfg.outlierPoints : 0;
    Object.assign(details, { robustZ: robustZ === null ? null : round1(robustZ), outsideIqr, extremeOutlier: extreme });

    // How far the comparison can be trusted: how similar and how many the comparable products are, and how much
    // their prices spread (Q3 more than ~3.3× Q1: they are probably not that comparable).
    const sizeFactor = 0.7 + 0.3 * Math.min(1, stats.count / 30);
    const spreadFactor = stats.logIqr > 1.2 ? 0.85 : 1;
    confidence = Math.round(LEVEL_WEIGHT[refs.level] * sizeFactor * spreadFactor * 100) / 100;

    let points = (devPoints + outlierPoints) * (0.5 + 0.5 * confidence);
    // A discount from a regular price that is itself in the usual range is a promotion, not a suspicious price.
    const old = subject.oldPrice ?? null;
    if (direction === 'low' && old && old > price) {
      const logOld = Math.log(old);
      const oldInRange = stats.logIqr > 0 ? logOld >= stats.logQ1 - fence && logOld <= stats.logQ3 + fence : Math.abs(logOld - stats.logMedian) <= 0.25;
      if (oldInRange && 1 - price / old <= cfg.maxPromoDiscount) {
        points *= cfg.promoFactor;
        details.promotion = true;
        reasons.push(`Sold at a ${Math.round((1 - price / old) * 100)}% discount from a regular price in the usual range (promotion).`);
      }
    }
    comparisonPoints = points;

    if (Math.abs(deviation) >= 25) {
      reasons.push(`Price is about ${Math.abs(Math.round(deviation))}% ${direction === 'low' ? 'below' : 'above'} the median of comparable listings (${taka(stats.median)}).`);
    }
    if (extreme) reasons.push('Price is an extreme outlier among comparable listings.');
    else if (outsideIqr) reasons.push('Price falls outside the expected statistical range of comparable listings.');
    reasons.push(`Compared with ${stats.count} similar products (${LEVEL_TEXT[refs.level]}${facts.condition !== 'new' ? `, ${facts.condition}` : ''}).`);
  } else {
    reasons.push('Not enough similar products to compare the price with.');
  }

  // A change of the product's own price: against the previous price, and against the oldest price of the window
  // (several small steps add up to the same change).
  let changePoints = 0;
  let changePct: number | null = previous ? round1((price / previous - 1) * 100) : null;
  const bases = [previous, history.windowStartPrice].filter((b): b is number => Boolean(b && b > 0 && b !== price));
  if (bases.length) {
    const biggest = bases.reduce((a, b) => (Math.abs(Math.log(price / b)) > Math.abs(Math.log(price / a)) ? b : a));
    const logChange = Math.abs(Math.log(price / biggest));
    if (logChange >= Math.log(cfg.changeFactor)) {
      changePoints = Math.min(cfg.changeMax, cfg.changeScale * logChange);
      // Turned into a sale (the old price became the crossed-out regular price), within a normal discount.
      if (price < biggest && subject.oldPrice && Math.abs(subject.oldPrice - biggest) / biggest < 0.05 && 1 - price / biggest <= cfg.maxPromoDiscount) {
        changePoints *= cfg.promoFactor;
      }
      changePct = round1((price / biggest - 1) * 100);
      reasons.push(`The price changed by ${pct(changePct)} (from ${taka(biggest)}${biggest !== previous ? ` within ${cfg.changeWindowDays} days` : ''}).`);
    }
  }
  let repeatPoints = 0;
  if (history.changesLast24h > cfg.maxChangesPerDay) {
    repeatPoints = cfg.repeatPoints;
    reasons.push(`The price was changed ${history.changesLast24h} times in the last 24 hours.`);
  }

  let score = Math.round(Math.min(100, comparisonPoints + changePoints + repeatPoints));
  // Never held for its price on too little data.
  if (refs.level === 'none') score = Math.min(score, cfg.noDataMaxScore);
  const riskLevel = riskLevelOf(score, cfg);

  let anomalyType: PriceAnomalyType = 'NONE';
  if (riskLevel !== 'NORMAL') {
    if (direction && comparisonPoints >= changePoints) anomalyType = direction === 'low' ? 'UNUSUALLY_LOW_PRICE' : 'UNUSUALLY_HIGH_PRICE';
    else if (changePoints > 0) anomalyType = 'EXTREME_PRICE_CHANGE';
    else if (direction) anomalyType = direction === 'low' ? 'UNUSUALLY_LOW_PRICE' : 'UNUSUALLY_HIGH_PRICE';
  } else if (refs.level === 'none') anomalyType = 'INSUFFICIENT_DATA';
  if (refs.level === 'none' && anomalyType === 'NONE') anomalyType = 'INSUFFICIENT_DATA';

  const range = stats && refs.level !== 'none' ? { low: Math.round(stats.q1), high: Math.round(stats.q3) } : null;
  const rangeText = range ? (range.low === range.high ? ` Comparable products typically cost ${taka(range.low)}.` : ` Comparable products typically cost ${taka(range.low)}–${taka(range.high)}.`) : '';
  let message: string;
  if (riskLevel === 'NORMAL') {
    message = refs.level === 'none' ? 'There aren’t enough similar products yet to compare this price.' : 'Your price is in line with similar products.';
  } else if (anomalyType === 'UNUSUALLY_LOW_PRICE' || anomalyType === 'UNUSUALLY_HIGH_PRICE') {
    message = `Your listed price appears significantly ${anomalyType === 'UNUSUALLY_LOW_PRICE' ? 'lower' : 'higher'} than similar products.${rangeText} Please verify your price before publishing.`;
  } else if (anomalyType === 'EXTREME_PRICE_CHANGE' && changePct !== null) {
    message = `Your price changed by ${pct(changePct)}. Please verify your price before publishing.`;
  } else {
    message = 'Please verify your price before publishing.';
  }

  return {
    riskScore: score,
    riskLevel,
    anomalyType,
    status: statusFor(riskLevel, Boolean(subject.explained), cfg),
    listedPrice: price,
    referenceMedianPrice: stats && refs.level !== 'none' ? Math.round(stats.median) : null,
    typicalRange: range,
    deviationPercentage: deviation,
    priceChangePercentage: changePct,
    previousPrice: previous,
    confidence: refs.level === 'none' ? (changePoints > 0 ? 0.5 : 0) : confidence,
    message,
    reasons,
    explanationRecommended: riskLevel === 'MEDIUM' || riskLevel === 'HIGH' || riskLevel === 'CRITICAL',
    details,
  };
};

// ---------- The database side ----------

interface CacheEntry {
  at: number;
  items: PoolItem[];
  /** The categories the entry was built from: a price change in any of them clears it. */
  covers: Set<string>;
}
const pools = new Map<string, CacheEntry>();

/** Forgets the statistics of a category (after a price change, a new or a removed product in it). */
export const invalidatePriceStats = (categoryId?: Id | null) => {
  if (!categoryId) return;
  const id = String(categoryId);
  for (const [key, entry] of pools) if (entry.covers.has(id)) pools.delete(key);
};
export const clearPriceStatsCache = () => pools.clear();

interface PoolDoc {
  _id: mongoose.Types.ObjectId;
  seller?: mongoose.Types.ObjectId | null;
  price: number;
  categoryId: mongoose.Types.ObjectId;
  subcategory?: string;
  title: string;
  brand?: string;
  brandId?: mongoose.Types.ObjectId | null;
  highlights?: string[];
}

/** Listed products of these categories, newest first, without those held or rejected for their price. */
const loadPool = async (key: string, categoryIds: string[], cfg: PriceAnomalyConfig): Promise<PoolItem[]> => {
  const hit = pools.get(key);
  if (hit && Date.now() - hit.at < cfg.cacheMs) return hit.items;
  const docs = (await Product.find({ ...LISTED, categoryId: { $in: categoryIds.map((id) => new mongoose.Types.ObjectId(id)) }, price: { $gt: 0, $lte: cfg.maxPrice } })
    .sort({ updatedAt: -1 })
    .limit(cfg.maxComparables)
    .select('seller price categoryId subcategory title brand brandId highlights')
    .lean()) as unknown as PoolDoc[];
  const held = docs.length
    ? new Set(
        ((await PriceAnomaly.find({ product: { $in: docs.map((d) => d._id) }, reviewStatus: { $in: [...OPEN_PRICE_STATUSES, 'rejected'] } })
          .select('product')
          .lean()) as unknown as { product: mongoose.Types.ObjectId }[]).map((a) => String(a.product)),
      )
    : new Set<string>();
  const items: PoolItem[] = docs
    .filter((d) => !held.has(String(d._id)))
    .map((d) => {
      const text = [d.title, ...(d.highlights ?? [])].join(' \n ');
      return {
        id: String(d._id),
        seller: d.seller ? String(d.seller) : null,
        price: d.price,
        categoryId: String(d.categoryId),
        subcategory: (d.subcategory ?? '').trim().toLowerCase(),
        brandKey: d.brandId ? String(d.brandId) : d.brand ? brandKey(d.brand) : '',
        condition: conditionOf(text),
        specs: specsOf(text),
        tokens: titleTokens(d.title, d.brand ?? ''),
      };
    });
  if (pools.size > 300) pools.clear();
  pools.set(key, { at: Date.now(), items, covers: new Set(categoryIds) });
  return items;
};

/** The listing's brand as the pool knows it: the brand's id when it is in the brand list, else its name. */
const brandKeyOf = async (s: PriceSubject) => {
  if (s.brandId) return String(s.brandId);
  if (!s.brand?.trim()) return '';
  const found = (await Brand.findOne({ nameKey: brandKey(s.brand) }).select('_id').lean()) as { _id: mongoose.Types.ObjectId } | null;
  return found ? String(found._id) : brandKey(s.brand);
};

/** The product's recent price changes (ProductPriceHistory), plus the change being made now. */
const historyOf = async (s: PriceSubject, cfg: PriceAnomalyConfig): Promise<HistoryFacts> => {
  const pending = s.previousPrice && s.previousPrice > 0 && s.previousPrice !== s.price ? 1 : 0;
  if (!s.productId || !mongoose.isValidObjectId(s.productId)) return { windowStartPrice: null, changesLast24h: pending };
  const since = new Date(Date.now() - cfg.changeWindowDays * 86_400_000);
  const dayAgo = Date.now() - 86_400_000;
  const changes = (await ProductPriceHistory.find({ product: s.productId, createdAt: { $gte: since } })
    .sort({ createdAt: 1 })
    .limit(500)
    .select('previousPrice createdAt')
    .lean()) as unknown as { previousPrice: number; createdAt: Date }[];
  return {
    windowStartPrice: changes[0]?.previousPrice ?? null,
    changesLast24h: changes.filter((c) => c.createdAt.getTime() >= dayAgo).length + pending,
  };
};

/**
 * Analyses a price against similar listed products and the product's own history. A handful of indexed queries,
 * mostly served from the category cache. Throws only for database errors.
 */
export const analyzePrice = async (s: PriceSubject & { explained?: boolean }, cfg: PriceAnomalyConfig = priceAnomalyConfig()): Promise<PriceAnalysisResult> => {
  const tree = await loadCategoryTree();
  const node = (s.categoryId && tree.byId.get(String(s.categoryId))) || (s.category ? tree.bySlug.get(s.category) : undefined);
  const [key, history] = await Promise.all([brandKeyOf(s), historyOf(s, cfg)]);
  const facts = factsOf(s, key);

  let refs: References = { level: 'none', prices: [] };
  if (node && Number.isFinite(s.price) && s.price > 0) {
    const main = node.ancestors[0] ?? null;
    const [leaf, parent] = await Promise.all([
      loadPool(`leaf:${node.id}`, subtree(node).map((n) => n.id), cfg),
      main ? loadPool(`tree:${main.id}`, subtree(main).map((n) => n.id), cfg) : Promise.resolve(null),
    ]);
    refs = selectReferences(facts, leaf, parent, cfg);
  }
  return scorePrice(s, refs, history, facts, cfg);
};
