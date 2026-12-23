// Odd-price detection (docs/PRICE_ANOMALY.md): what is stored. One alert per product (PriceAnomaly), one history entry
// per price change (ProductPriceHistory), the admin list, its statistics and the review records.

import type { PriceAnomalyItem, PriceAnomalyNote, PriceAnomalyQuery, PriceAnomalyStats, PriceHistoryEntry, PriceReviewAction, PriceReviewStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { priceAnomalyConfig } from '../../config/priceAnomaly.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import PriceAnomaly, { OPEN_PRICE_STATUSES } from '../../models/PriceAnomaly.ts';
import Product from '../../models/Product.js';
import ProductPriceHistory from '../../models/ProductPriceHistory.ts';
import User from '../../models/User.js';
import { loadCategoryTree, subtree } from '../categoryTree.ts';
import { invalidatePriceStats, type PriceAnalysisResult } from './priceAnomalyDetection.service.ts';

type Id = mongoose.Types.ObjectId | string;
const oid = (id: Id) => (typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The moderation rules raised by a price analysis (services/listingModeration/defaultRules.ts). */
export const PRICE_RULE_IDS = ['PRICE-RISK-HIGH', 'PRICE-RISK-MEDIUM'];

// ---------- Price history ----------

/** Stores a change of a product's price. Same price: nothing is written. Never throws. */
export const recordPriceChange = async (c: { productId: Id; sellerId: Id | null; categoryId?: Id | null; previousPrice: number | null | undefined; newPrice: number; changedBy: 'seller' | 'admin' }) => {
  invalidatePriceStats(c.categoryId);
  if (c.previousPrice == null || !(c.previousPrice > 0) || c.previousPrice === c.newPrice) return;
  try {
    await ProductPriceHistory.create({
      product: oid(c.productId),
      seller: c.sellerId ? oid(c.sellerId) : null,
      previousPrice: c.previousPrice,
      newPrice: c.newPrice,
      changePercentage: round1(((c.newPrice - c.previousPrice) / c.previousPrice) * 100),
      changedBy: c.changedBy,
    });
  } catch (err) {
    console.error('[price] history failed:', (err as Error).message);
  }
};

interface HistoryDoc {
  _id: mongoose.Types.ObjectId;
  previousPrice: number;
  newPrice: number;
  changePercentage: number;
  changedBy: 'seller' | 'admin';
  createdAt: Date;
}
const historyJson = (h: HistoryDoc): PriceHistoryEntry => ({
  id: String(h._id),
  previousPrice: h.previousPrice,
  newPrice: h.newPrice,
  changePercentage: h.changePercentage,
  changedBy: h.changedBy,
  at: h.createdAt.toISOString(),
});

export const priceHistoryOf = async (productId: Id, page = 1, limit = 20) => {
  const filter = { product: oid(productId) };
  const [docs, total] = await Promise.all([
    ProductPriceHistory.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean() as unknown as Promise<HistoryDoc[]>,
    ProductPriceHistory.countDocuments(filter),
  ]);
  return { history: docs.map(historyJson), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** Deleting a product: its alert goes (its history stays, it is small and explains past decisions). */
export const forgetPriceAnomaly = async (productId: Id) => {
  await PriceAnomaly.deleteOne({ product: oid(productId), reviewStatus: { $in: [...OPEN_PRICE_STATUSES, 'resolved'] } }).catch(() => undefined);
};

// ---------- Alerts ----------

interface AnomalyDoc {
  _id: mongoose.Types.ObjectId;
  product: mongoose.Types.ObjectId;
  seller: mongoose.Types.ObjectId | null;
  category: string;
  categoryId: mongoose.Types.ObjectId | null;
  listedPrice: number;
  previousPrice: number | null;
  referenceMedianPrice: number | null;
  referenceLow: number | null;
  referenceHigh: number | null;
  deviationPercentage: number | null;
  priceChangePercentage: number | null;
  riskScore: number;
  riskLevel: PriceAnomalyItem['riskLevel'];
  anomalyType: PriceAnomalyItem['anomalyType'];
  confidence: number;
  reasons: string[];
  details: PriceAnalysisResult['details'] | null;
  reviewStatus: PriceReviewStatus;
  sellerExplanation: string;
  adminReview: { decision: PriceReviewAction; reason: string; reviewedBy: mongoose.Types.ObjectId | null; reviewedAt: Date } | null;
  notes: { text: string; by: mongoose.Types.ObjectId | null; at: Date }[];
  detectionCount: number;
  flaggedAt: Date;
  lastDetectedAt: Date;
}

/**
 * Stores the analysis of a seller's listing as it was saved. Medium risk or more opens (or updates) the product's
 * single alert; a normal price closes an open one as resolved. An admin's decision about the same price is kept: the
 * same price never raises a second alert. Never throws.
 */
export const savePriceAnalysis = async (p: { productId: Id; sellerId: Id | null; category: string; categoryId: Id | null; oldPrice: number | null; explanation: string; result: PriceAnalysisResult }) => {
  const { result } = p;
  const cfg = priceAnomalyConfig();
  try {
    const productId = oid(p.productId);
    const existing = (await PriceAnomaly.findOne({ product: productId }).select('reviewStatus listedPrice').lean()) as unknown as Pick<AnomalyDoc, 'reviewStatus' | 'listedPrice'> | null;
    const unusual = result.riskScore >= cfg.thresholds.medium;
    if (!unusual) {
      if (existing && (OPEN_PRICE_STATUSES as readonly string[]).includes(existing.reviewStatus)) {
        await PriceAnomaly.updateOne({ product: productId }, { $set: { reviewStatus: 'resolved', listedPrice: result.listedPrice, riskScore: result.riskScore, riskLevel: result.riskLevel, lastDetectedAt: new Date() } });
      }
      return;
    }
    const decided = existing && ['approved', 'false_positive'].includes(existing.reviewStatus) && existing.listedPrice === result.listedPrice;
    const reviewStatus: PriceReviewStatus = decided ? existing.reviewStatus : result.riskLevel === 'MEDIUM' ? 'flagged' : 'pending';
    const now = new Date();
    const fields = {
      seller: p.sellerId ? oid(p.sellerId) : null,
      category: p.category,
      categoryId: p.categoryId ? oid(p.categoryId) : null,
      listedPrice: result.listedPrice,
      oldPrice: p.oldPrice,
      previousPrice: result.previousPrice,
      referenceMedianPrice: result.referenceMedianPrice,
      referenceLow: result.typicalRange?.low ?? null,
      referenceHigh: result.typicalRange?.high ?? null,
      deviationPercentage: result.deviationPercentage,
      absDeviation: Math.abs(result.deviationPercentage ?? result.priceChangePercentage ?? 0),
      priceChangePercentage: result.priceChangePercentage,
      riskScore: result.riskScore,
      riskLevel: result.riskLevel,
      anomalyType: result.anomalyType,
      confidence: result.confidence,
      reasons: result.reasons,
      details: result.details,
      reviewStatus,
      lastDetectedAt: now,
      ...(p.explanation && { sellerExplanation: p.explanation.slice(0, 1000) }),
    };
    if (!existing) {
      await PriceAnomaly.updateOne({ product: productId }, { $set: fields, $setOnInsert: { flaggedAt: now, detectionCount: 1 } }, { upsert: true });
    } else {
      // A new price that is unusual again: a new alert on the same record (flaggedAt moves when it reopens).
      const reopened = !decided && !(OPEN_PRICE_STATUSES as readonly string[]).includes(existing.reviewStatus);
      await PriceAnomaly.updateOne({ product: productId }, { $set: { ...fields, ...(reopened && { flaggedAt: now }) }, $inc: { detectionCount: decided ? 0 : 1 } });
    }
  } catch (err) {
    console.error('[price] saving the analysis failed:', (err as Error).message);
  }
};

/** An admin decided about the listing in the moderation queue: an open price alert follows the decision. */
export const syncPriceDecision = async (productId: Id, decision: 'approve' | 'reject' | 'request_changes' | 'escalate', adminId: Id, reason: string) => {
  if (decision === 'escalate') return;
  const status: PriceReviewStatus = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'clarification_requested';
  const action: PriceReviewAction = decision === 'approve' ? 'approve' : decision === 'reject' ? 'reject' : 'request_clarification';
  await PriceAnomaly.updateOne(
    { product: oid(productId), reviewStatus: { $in: OPEN_PRICE_STATUSES } },
    { $set: { reviewStatus: status, adminReview: { decision: action, reason, reviewedBy: oid(adminId), reviewedAt: new Date() } } },
  ).catch((err) => console.error('[price] sync failed:', (err as Error).message));
};

/** Records an admin's review on the alert (the listing's own status is changed by the moderation decision). */
export const setPriceReview = async (id: Id, action: PriceReviewAction, reason: string, adminId: Id) => {
  const now = new Date();
  if (action === 'note') {
    return PriceAnomaly.updateOne({ _id: oid(id) }, { $push: { notes: { text: reason, by: oid(adminId), at: now } } });
  }
  const status: PriceReviewStatus = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : action === 'false_positive' ? 'false_positive' : 'clarification_requested';
  return PriceAnomaly.updateOne(
    { _id: oid(id) },
    {
      $set: { reviewStatus: status, adminReview: { decision: action, reason, reviewedBy: oid(adminId), reviewedAt: now } },
      ...(reason && { $push: { notes: { text: `${action.replace('_', ' ')}: ${reason}`, by: oid(adminId), at: now } } }),
    },
  );
};

/** Moderation findings of the listing other than its price that still hold it. */
export const otherListingFindings = async (productId: Id) => {
  const record = (await ListingModeration.findOne({ product: oid(productId) }).select('hits status').lean()) as unknown as { status: string; hits: { ruleId: string; appliedAction: string }[] } | null;
  return { status: record?.status ?? null, others: (record?.hits ?? []).filter((h) => h.appliedAction !== 'allow' && !PRICE_RULE_IDS.includes(h.ruleId)).length };
};

// ---------- Admin list ----------

interface ProductBrief {
  _id: mongoose.Types.ObjectId;
  title: string;
  slug?: string;
  images?: { secure_url?: string; isPrimary?: boolean }[];
  image?: string;
  moderation?: { status?: string };
}
interface UserBrief {
  _id: mongoose.Types.ObjectId;
  name?: string;
  seller?: { shopName?: string };
}

const nameOf = (u: UserBrief | undefined) => u?.seller?.shopName || u?.name || '';

const decorate = async (docs: AnomalyDoc[]): Promise<PriceAnomalyItem[]> => {
  if (!docs.length) return [];
  const [products, users, tree] = await Promise.all([
    Product.find({ _id: { $in: docs.map((d) => d.product) } })
      .select('title slug images image moderation')
      .lean() as unknown as Promise<ProductBrief[]>,
    User.find({ _id: { $in: docs.map((d) => d.seller).filter(Boolean) } })
      .select('name seller.shopName')
      .lean() as unknown as Promise<UserBrief[]>,
    loadCategoryTree(),
  ]);
  const byProduct = new Map(products.map((p) => [String(p._id), p]));
  const byUser = new Map(users.map((u) => [String(u._id), u]));
  return docs.map((d) => {
    const p = byProduct.get(String(d.product));
    const image = p?.images?.find((i) => i.isPrimary)?.secure_url ?? p?.images?.[0]?.secure_url ?? p?.image ?? '';
    return {
      id: String(d._id),
      productId: String(d.product),
      productTitle: p?.title ?? '',
      productSlug: p?.slug ?? null,
      image,
      category: tree.bySlug.get(d.category)?.name ?? d.category,
      sellerId: d.seller ? String(d.seller) : null,
      sellerName: d.seller ? nameOf(byUser.get(String(d.seller))) : 'ShopSphere',
      listedPrice: d.listedPrice,
      referenceMedianPrice: d.referenceMedianPrice,
      typicalRange: d.referenceLow != null && d.referenceHigh != null ? { low: d.referenceLow, high: d.referenceHigh } : null,
      deviationPercentage: d.deviationPercentage,
      priceChangePercentage: d.priceChangePercentage,
      previousPrice: d.previousPrice,
      riskScore: d.riskScore,
      riskLevel: d.riskLevel,
      anomalyType: d.anomalyType,
      confidence: d.confidence,
      reasons: d.reasons,
      reviewStatus: d.reviewStatus,
      listingStatus: p?.moderation?.status ?? null,
      sellerExplanation: d.sellerExplanation,
      detectionCount: d.detectionCount,
      flaggedAt: d.flaggedAt.toISOString(),
      lastDetectedAt: d.lastDetectedAt.toISOString(),
    };
  });
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const listPriceAnomalies = async (q: Required<Pick<PriceAnomalyQuery, 'status' | 'sort' | 'page' | 'limit'>> & PriceAnomalyQuery) => {
  const filter: Record<string, unknown> = {};
  if (q.status === 'open') filter.reviewStatus = { $in: OPEN_PRICE_STATUSES };
  else if (q.status !== 'all') filter.reviewStatus = q.status;
  if (q.riskLevel) filter.riskLevel = q.riskLevel;
  if (q.category) {
    const tree = await loadCategoryTree();
    const node = tree.bySlug.get(q.category);
    // A category and the ones under it.
    filter.category = node ? { $in: subtree(node).map((n) => n.slug) } : q.category;
  }
  if (q.seller) {
    if (mongoose.isValidObjectId(q.seller)) filter.seller = oid(q.seller);
    else {
      const re = new RegExp(escapeRegex(q.seller.trim()), 'i');
      const sellers = (await User.find({ role: 'seller', $or: [{ 'seller.shopName': re }, { name: re }] }).select('_id').limit(50).lean()) as unknown as { _id: mongoose.Types.ObjectId }[];
      filter.seller = { $in: sellers.map((s) => s._id) };
    }
  }
  if (q.from || q.to) {
    filter.lastDetectedAt = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lte: new Date(new Date(q.to).getTime() + 86_399_999) }) };
  }
  const sort: Record<string, 1 | -1> = q.sort === 'risk' ? { riskScore: -1, lastDetectedAt: -1 } : q.sort === 'deviation' ? { absDeviation: -1, lastDetectedAt: -1 } : { lastDetectedAt: -1 };
  const [docs, total, stats] = await Promise.all([
    PriceAnomaly.find(filter)
      .sort({ ...sort, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean() as unknown as Promise<AnomalyDoc[]>,
    PriceAnomaly.countDocuments(filter),
    priceAnomalyStats(),
  ]);
  return { items: await decorate(docs), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), stats };
};

export const priceAnomalyStats = async (): Promise<PriceAnomalyStats> => {
  const [byStatus, byRisk, byCategory, tree] = await Promise.all([
    PriceAnomaly.aggregate<{ _id: PriceReviewStatus; n: number }>([{ $group: { _id: '$reviewStatus', n: { $sum: 1 } } }]),
    PriceAnomaly.aggregate<{ _id: string; n: number }>([{ $match: { reviewStatus: { $in: OPEN_PRICE_STATUSES } } }, { $group: { _id: '$riskLevel', n: { $sum: 1 } } }]),
    PriceAnomaly.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }, { $limit: 5 }]),
    loadCategoryTree(),
  ]);
  const s = (k: PriceReviewStatus) => byStatus.find((x) => x._id === k)?.n ?? 0;
  const r = (k: string) => byRisk.find((x) => x._id === k)?.n ?? 0;
  return {
    totalFlagged: byStatus.reduce((sum, x) => sum + x.n, 0),
    open: s('pending') + s('flagged') + s('clarification_requested'),
    highRisk: r('HIGH'),
    criticalRisk: r('CRITICAL'),
    pendingReview: s('pending'),
    flagged: s('flagged'),
    clarificationRequested: s('clarification_requested'),
    approved: s('approved'),
    rejected: s('rejected'),
    falsePositive: s('false_positive'),
    resolved: s('resolved'),
    topCategories: byCategory.map((c) => ({ category: c._id, name: tree.bySlug.get(c._id)?.name ?? c._id, count: c.n })),
  };
};

export const priceAnomalyDetail = async (id: Id) => {
  const doc = (await PriceAnomaly.findById(oid(id)).lean()) as unknown as AnomalyDoc | null;
  if (!doc) return null;
  const [item] = await decorate([doc]);
  const people = [...doc.notes.map((n) => n.by), doc.adminReview?.reviewedBy].filter(Boolean) as mongoose.Types.ObjectId[];
  const [users, history, findings] = await Promise.all([
    User.find({ _id: { $in: people } }).select('name').lean() as unknown as Promise<UserBrief[]>,
    priceHistoryOf(doc.product, 1, 20),
    otherListingFindings(doc.product),
  ]);
  const names = new Map(users.map((u) => [String(u._id), u.name ?? '']));
  const notes: PriceAnomalyNote[] = doc.notes.map((n) => ({ text: n.text, by: n.by ? String(n.by) : null, byName: n.by ? (names.get(String(n.by)) ?? '') : '', at: n.at.toISOString() })).reverse();
  return {
    item,
    details: doc.details ?? null,
    notes,
    adminReview: doc.adminReview?.decision
      ? {
          decision: doc.adminReview.decision,
          reason: doc.adminReview.reason,
          reviewedBy: doc.adminReview.reviewedBy ? String(doc.adminReview.reviewedBy) : null,
          reviewerName: doc.adminReview.reviewedBy ? (names.get(String(doc.adminReview.reviewedBy)) ?? '') : '',
          reviewedAt: doc.adminReview.reviewedAt.toISOString(),
        }
      : null,
    history: history.history,
    otherFindings: findings.others,
    doc,
  };
};
