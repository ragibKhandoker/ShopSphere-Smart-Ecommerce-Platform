// Listing moderation for people (docs/LISTING_MODERATION.md): the admin queue, the review of one listing, admin
// decisions, analytics and the audit trail; and what sellers may see of their own listings.

import type {
  ModerationAuditEntry,
  ModerationCategory,
  ModerationHistoryEntry,
  ModerationHit,
  ModerationJobStatus,
  ModerationJobType,
  ModerationListingDetail,
  ModerationQueueItem,
  ModerationRule as RuleJson,
  ModerationSeverity,
  ModerationStatus,
  SellerModerationListing,
  SellerModerationReason,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import ListingModeration from '../../models/ListingModeration.ts';
import ModerationAuditLog from '../../models/ModerationAuditLog.ts';
import ModerationJob from '../../models/ModerationJob.ts';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { productsChanged } from '../productEvents.ts';
import { clearRecommendationCache } from '../recommendations.ts';
import { buildContext } from './context.ts';
import { syncPriceDecision } from '../priceAnomaly/priceAnomalyRecords.service.ts';
import { decide, isAsyncRule, runRules, sellerReasons } from './engine.ts';
import { HELD, engineConfig, listingInputOf, newRevision, notifySeller, sellerSummary, writeAudit } from './listing-moderation.service.ts';
import { cancelActiveJobs } from './moderationOrchestrator.service.ts';
import { loadRules } from './rules.ts';

type Id = mongoose.Types.ObjectId;
type Lean = Record<string, unknown> & { _id: Id };

const oid = (id: string) => new mongoose.Types.ObjectId(id);
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ATTENTION: ModerationStatus[] = ['checking', 'flagged', 'pending_review'];
/** For sellers, "attention" means the seller has to act; checking and pending_review are only waiting. */
const SELLER_ATTENTION: ModerationStatus[] = ['flagged', 'rejected', 'changes_requested', 'suspended'];
const STATUSES: ModerationStatus[] = ['checking', 'approved', 'flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'];

interface RecordDoc {
  _id: Id;
  product: Id;
  seller: Id | null;
  status: ModerationStatus;
  score: number;
  categories: ModerationCategory[];
  severity: ModerationSeverity | null;
  hits: ModerationHit[];
  reasons: SellerModerationReason[];
  provider: string;
  providerState: ModerationListingDetail['provider']['state'];
  providerError: string | null;
  requiresManualReview: boolean;
  decidedBy: 'system' | 'admin';
  autoStatus: ModerationStatus | null;
  reviewedBy: Id | null;
  reviewedAt: Date | null;
  feedback: string;
  processingMs: number | null;
  submittedAt: Date;
  checkedAt: Date | null;
  updatedAt: Date;
}

// ---------- Queue ----------

export interface QueueQuery {
  status: 'all' | 'attention' | ModerationStatus;
  category?: ModerationCategory;
  severity?: ModerationSeverity;
  search?: string;
  page: number;
  limit: number;
}

const sellersById = async (ids: unknown[]) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const users = unique.length ? ((await User.find({ _id: { $in: unique } }).select('name seller.shopName seller.slug').lean()) as unknown as { _id: Id; name: string; seller?: { shopName?: string; slug?: string } }[]) : [];
  return new Map(users.map((u) => [String(u._id), u]));
};

export const moderationQueue = async (q: QueueQuery) => {
  const filter: Record<string, unknown> = {};
  if (q.status === 'attention') filter.status = { $in: ATTENTION };
  else if (q.status !== 'all') filter.status = q.status;
  if (q.category) filter.categories = q.category;
  if (q.severity) filter.severity = q.severity;
  if (q.search) {
    const re = new RegExp(escapeRegex(q.search.slice(0, 80)), 'i');
    const products = (await Product.find({ $or: [{ title: re }, { sku: re }, { brand: re }] }).select('_id').limit(500).lean()) as unknown as { _id: Id }[];
    filter.product = { $in: products.map((p) => p._id) };
  }
  const [docs, total, grouped] = await Promise.all([
    ListingModeration.find(filter).sort({ submittedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select('product seller status categories severity score decidedBy submittedAt').lean() as unknown as Promise<RecordDoc[]>,
    ListingModeration.countDocuments(filter),
    ListingModeration.aggregate<{ _id: ModerationStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const products = (await Product.find({ _id: { $in: docs.map((d) => d.product) } }).select('title image category').lean()) as unknown as { _id: Id; title: string; image?: string; category: string }[];
  const byProduct = new Map(products.map((p) => [String(p._id), p]));
  const sellers = await sellersById(docs.map((d) => d.seller));
  const items: BeforeJson<ModerationQueueItem>[] = docs.map((d) => {
    const p = byProduct.get(String(d.product));
    const s = d.seller ? sellers.get(String(d.seller)) : undefined;
    return {
      productId: String(d.product),
      title: p?.title ?? '(deleted product)',
      image: p?.image ?? '',
      category: p?.category ?? '',
      seller: s ? { id: String(s._id), name: s.name, shopName: s.seller?.shopName ?? '' } : null,
      status: d.status,
      categories: d.categories ?? [],
      severity: d.severity ?? null,
      score: d.score ?? 0,
      decidedBy: d.decidedBy,
      detectedAt: d.submittedAt,
    };
  });
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ModerationStatus, number>;
  for (const g of grouped) counts[g._id] = g.n;
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  return { items, page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)), counts: { all, attention: ATTENTION.reduce((n, s) => n + counts[s], 0), ...counts } };
};

// ---------- History ----------

const historyOf = async (filter: Record<string, unknown>, forSeller: boolean, limit = 50, skip = 0): Promise<BeforeJson<ModerationHistoryEntry>[]> => {
  const logs = (await ModerationAuditLog.find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(limit).lean()) as unknown as (Lean & {
    action: ModerationHistoryEntry['action'];
    actorRole: ModerationHistoryEntry['actorRole'];
    actor: Id | null;
    previousStatus: ModerationStatus | null;
    newStatus: ModerationStatus | null;
    reason: string;
    sellerReason: string;
    ruleIds: string[];
    at: Date;
  })[];
  const actors = forSeller ? new Map() : await sellersById(logs.map((l) => l.actor));
  return logs
    // Sellers don't see internal steps: escalations, provider failures and photo-match reviews (which concern
    // another seller's listing too).
    .filter((l) => !forSeller || !(['escalate', 'provider_failed'].includes(l.action) || l.action.startsWith('photo_')))
    .map((l) => ({
      id: String(l._id),
      action: l.action,
      actorRole: l.actorRole,
      previousStatus: l.previousStatus,
      newStatus: l.newStatus,
      reason: forSeller ? l.sellerReason : l.reason || l.sellerReason,
      ruleIds: forSeller ? [] : l.ruleIds ?? [],
      ...(!forSeller && l.actor && { actorName: actors.get(String(l.actor))?.name ?? '' }),
      at: l.at,
    }));
};

// ---------- One listing ----------

interface ProductDoc {
  _id: Id;
  title: string;
  brand?: string;
  category: string;
  categoryId?: Id | null;
  subcategory?: string;
  sku?: string;
  shortDescription?: string;
  description?: string;
  highlights?: string[];
  tags?: string[];
  price: number;
  oldPrice?: number;
  stock: number;
  status: string;
  visibility?: string;
  image?: string;
  images?: { secure_url: string }[];
  seller?: Id | null;
  moderation?: { status?: ModerationStatus; rev?: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const loadProduct = (productId: string) => Product.findById(productId).lean() as unknown as Promise<ProductDoc | null>;

export const listingDetail = async (productId: string): Promise<BeforeJson<ModerationListingDetail> | null> => {
  const product = await loadProduct(productId);
  if (!product) return null;
  let record = (await ListingModeration.findOne({ product: product._id }).lean()) as unknown as RecordDoc | null;
  // A product from before moderation (or an admin's own): what the rules would say now, not saved.
  if (!record) {
    const rules = await loadRules();
    const input = listingInputOf(product as unknown as Parameters<typeof listingInputOf>[0]);
    const ctx = await buildContext(input, { productId: product._id, sellerId: product.seller ?? null, categoryId: product.categoryId });
    const hits = runRules(input, rules, ctx, (r) => !isAsyncRule(r));
    const decision = decide(hits, engineConfig());
    record = {
      _id: product._id,
      product: product._id,
      seller: product.seller ?? null,
      status: product.moderation?.status ?? 'approved',
      score: decision.score,
      categories: decision.categories,
      severity: null,
      hits,
      reasons: sellerReasons(hits, rules),
      provider: 'rules',
      providerState: 'not_used',
      providerError: null,
      requiresManualReview: false,
      decidedBy: 'system',
      autoStatus: null,
      reviewedBy: null,
      reviewedAt: null,
      feedback: '',
      processingMs: null,
      submittedAt: product.createdAt,
      checkedAt: null,
      updatedAt: product.updatedAt,
    };
  }

  let seller: ModerationListingDetail['seller'] = null;
  if (product.seller) {
    const [user, products, rejected, inReview] = await Promise.all([
      User.findById(product.seller).select('name createdAt seller.shopName seller.slug seller.status').lean() as unknown as Promise<{ _id: Id; name: string; createdAt?: Date; seller?: { shopName?: string; slug?: string; status?: string } } | null>,
      Product.countDocuments({ seller: product.seller }),
      ListingModeration.countDocuments({ seller: product.seller, status: { $in: ['rejected', 'changes_requested'] } }),
      ListingModeration.countDocuments({ seller: product.seller, status: { $in: ['flagged', 'pending_review'] } }),
    ]);
    if (user) {
      seller = {
        id: String(user._id),
        name: user.name,
        shopName: user.seller?.shopName ?? '',
        shopSlug: user.seller?.slug ?? '',
        sellerStatus: user.seller?.status ?? '',
        joinedAt: iso(user.createdAt),
        products,
        rejected,
        inReview,
      };
    }
  }
  const reviewer = record.reviewedBy ? ((await User.findById(record.reviewedBy).select('name').lean()) as unknown as { name: string } | null) : null;
  const images = product.images?.length ? product.images.map((i) => i.secure_url) : product.image ? [product.image] : [];
  return {
    product: {
      id: String(product._id),
      title: product.title,
      brand: product.brand ?? '',
      category: product.category,
      subcategory: product.subcategory ?? '',
      sku: product.sku ?? '',
      shortDescription: product.shortDescription ?? '',
      description: product.description ?? '',
      highlights: product.highlights ?? [],
      tags: product.tags ?? [],
      price: product.price,
      oldPrice: product.oldPrice ?? null,
      stock: product.stock,
      status: product.status,
      visibility: product.visibility ?? 'public',
      images,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    },
    seller,
    status: record.status,
    score: record.score,
    categories: record.categories ?? [],
    hits: record.hits ?? [],
    reasons: record.reasons ?? [],
    provider: { name: record.provider, state: record.providerState, error: record.providerError },
    requiresManualReview: record.requiresManualReview,
    decidedBy: record.decidedBy,
    reviewedBy: reviewer?.name ?? null,
    reviewedAt: record.reviewedAt,
    feedback: record.feedback ?? '',
    processingMs: record.processingMs,
    checkedAt: record.checkedAt,
    history: await historyOf({ product: product._id }, false),
  };
};

// ---------- Admin decisions ----------

export type AdminDecision = 'approve' | 'reject' | 'request_changes' | 'escalate' | 'suspend';
const TARGET: Record<AdminDecision, ModerationStatus> = { approve: 'approved', reject: 'rejected', request_changes: 'changes_requested', escalate: 'pending_review', suspend: 'suspended' };
export const DECISION_MESSAGES: Record<AdminDecision, string> = {
  approve: 'Listing approved: it is on sale now.',
  reject: 'Listing rejected. The seller was told why.',
  request_changes: 'Changes requested. The seller was asked to edit the listing.',
  escalate: 'Escalated for further review.',
  suspend: 'Listing suspended: it is hidden from the shop. The seller was told why.',
};

export type DecisionOutcome = { ok: true; status: ModerationStatus; previous: ModerationStatus } | { ok: false; why: 'not_found' | 'changed' | 'no_seller' };

/**
 * An admin's decision. Conditional on the status the admin saw being still current: a check or another admin
 * finishing meanwhile makes it fail with `changed` instead of overwriting. Ends any background check of the listing.
 */
export interface DecisionOptions {
  /** The audit entry's action when it isn't the decision's own (moderation center: evidence_requested, false_positive). */
  auditAction?: 'evidence_requested' | 'false_positive';
  /** An admin marked the engine's hold a false positive. */
  falsePositive?: boolean;
}

export const decideListing = async (productId: string, decision: AdminDecision, reason: string, adminId: string, opts: DecisionOptions = {}): Promise<DecisionOutcome> => {
  const product = await loadProduct(productId);
  if (!product) return { ok: false, why: 'not_found' };
  if (!product.seller) return { ok: false, why: 'no_seller' };
  const target = TARGET[decision];
  const now = new Date();
  let record = (await ListingModeration.findOne({ product: product._id }).select('status autoStatus decidedBy rev').lean()) as unknown as Pick<RecordDoc, 'status' | 'autoStatus' | 'decidedBy'> & { rev: string } | null;
  const rev = record?.rev ?? product.moderation?.rev ?? newRevision();
  if (!record) {
    // A product from before moderation: its record starts now, as approved (it was on sale).
    await ListingModeration.updateOne(
      { product: product._id },
      { $setOnInsert: { seller: product.seller, status: product.moderation?.status ?? 'approved', rev, provider: 'rules', providerState: 'not_used', decidedBy: 'system', submittedAt: product.createdAt, firstCheck: false, wasApproved: true } },
      { upsert: true },
    );
    record = { status: product.moderation?.status ?? 'approved', autoStatus: null, decidedBy: 'system', rev };
  }
  const previous = record.status;
  // The engine had held it back and an admin lets it through: a false positive (analytics, rule performance).
  const autoHeld = record.autoStatus !== null && HELD.includes(record.autoStatus) && record.autoStatus !== 'changes_requested';
  const sellerVisible = decision !== 'escalate';
  const updated = await ListingModeration.updateOne(
    { product: product._id, status: previous },
    {
      $set: {
        status: target,
        decidedBy: 'admin',
        reviewedBy: oid(adminId),
        reviewedAt: now,
        requiresManualReview: decision === 'escalate',
        ...(sellerVisible && { feedback: reason }),
        falsePositive: decision === 'approve' && (autoHeld || Boolean(opts.falsePositive)),
        'job.due': false,
        'job.lockedUntil': null,
        'job.lockToken': null,
      },
    },
  );
  if (!updated.matchedCount) return { ok: false, why: 'changed' };
  await Product.updateOne({ _id: product._id }, { $set: { 'moderation.status': target, 'moderation.rev': rev, 'moderation.checkedAt': now } });
  if (target === 'approved' || previous === 'approved') clearRecommendationCache();
  // On sale (again): a price or stock change made while it was held back is told now.
  if (target === 'approved' && previous !== 'approved') void productsChanged([product._id as mongoose.Types.ObjectId]);
  await writeAudit({
    product: product._id,
    seller: product.seller,
    actor: adminId,
    actorRole: 'admin',
    action: opts.auditAction ?? decision,
    previousStatus: previous,
    newStatus: target,
    reason,
    sellerReason: sellerVisible ? reason : '',
  });
  if (previous !== target && !(decision === 'escalate' && (previous === 'flagged' || previous === 'pending_review'))) {
    await notifySeller({ productId: product._id, sellerId: product.seller, title: product.title }, target, previous, `admin-${now.getTime()}`, sellerVisible ? reason : '');
  }
  // An open price alert of the listing follows the decision (docs/PRICE_ANOMALY.md).
  if (decision !== 'suspend') await syncPriceDecision(product._id, decision, adminId, reason);
  // A check still queued for the listing is no longer needed (docs/AI_MODERATION_QUEUE.md).
  await cancelActiveJobs(product._id, 'Decided by an admin');
  return { ok: true, status: target, previous };
};

// ---------- Analytics ----------

const TZ = '+06:00';

export const moderationAnalytics = async (days: number) => {
  const since = new Date(Date.now() - days * 86_400_000);
  const [snapshot, categoryTotals, falsePositives, auto, daily, categories, rules, adminActions, processing] = await Promise.all([
    ListingModeration.aggregate<{ _id: ModerationStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ListingModeration.aggregate<{ _id: ModerationCategory; n: number }>([{ $unwind: '$categories' }, { $group: { _id: '$categories', n: { $sum: 1 } } }]),
    ListingModeration.countDocuments({ falsePositive: true }),
    ModerationAuditLog.aggregate<{ _id: ModerationStatus; n: number; spam: number; abuse: number; banned: number }>([
      { $match: { action: 'auto_decision', at: { $gte: since } } },
      {
        $group: {
          _id: '$newStatus',
          n: { $sum: 1 },
          spam: { $sum: { $cond: [{ $in: ['spam', '$categories'] }, 1, 0] } },
          abuse: { $sum: { $cond: [{ $in: ['abuse', '$categories'] }, 1, 0] } },
          banned: { $sum: { $cond: [{ $in: ['banned', '$categories'] }, 1, 0] } },
        },
      },
    ]),
    ModerationAuditLog.aggregate<{ _id: { day: string; status: ModerationStatus }; n: number }>([
      { $match: { action: 'auto_decision', at: { $gte: since } } },
      { $group: { _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: TZ } }, status: '$newStatus' }, n: { $sum: 1 } } },
    ]),
    ModerationAuditLog.aggregate<{ _id: ModerationCategory; n: number }>([
      { $match: { action: 'auto_decision', at: { $gte: since } } },
      { $unwind: '$categories' },
      { $group: { _id: '$categories', n: { $sum: 1 } } },
      { $sort: { n: -1 } },
    ]),
    ModerationAuditLog.aggregate<{ _id: string; n: number }>([
      { $match: { action: 'auto_decision', at: { $gte: since } } },
      { $unwind: '$ruleIds' },
      { $group: { _id: '$ruleIds', n: { $sum: 1 } } },
      { $sort: { n: -1 } },
      { $limit: 10 },
    ]),
    ModerationAuditLog.aggregate<{ _id: { action: string; held: boolean }; n: number }>([
      { $match: { actorRole: 'admin', action: { $in: ['approve', 'reject', 'request_changes', 'escalate'] }, at: { $gte: since } } },
      { $group: { _id: { action: '$action', held: { $in: ['$previousStatus', ['flagged', 'pending_review', 'rejected']] } }, n: { $sum: 1 } } },
    ]),
    ModerationAuditLog.aggregate<{ _id: null; avg: number }>([
      { $match: { action: 'auto_decision', at: { $gte: since }, processingMs: { $type: 'number' } } },
      { $group: { _id: null, avg: { $avg: '$processingMs' } } },
    ]),
  ]);

  const status = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ModerationStatus, number>;
  for (const s of snapshot) status[s._id] = s.n;
  const cat = Object.fromEntries(categoryTotals.map((c) => [c._id, c.n])) as Partial<Record<ModerationCategory, number>>;
  const autoBy = Object.fromEntries(auto.map((a) => [a._id, a])) as Partial<Record<ModerationStatus, (typeof auto)[number]>>;
  const automated = auto.reduce((n, a) => n + a.n, 0);
  const share = (n: number) => (automated ? Math.round((n / automated) * 10_000) / 10_000 : null);
  const sumOf = (key: 'spam' | 'abuse' | 'banned') => auto.reduce((n, a) => n + a[key], 0);

  const decisions = { approve: 0, reject: 0, request_changes: 0, escalate: 0 };
  let overturned = 0;
  let upheld = 0;
  for (const a of adminActions) {
    decisions[a._id.action as keyof typeof decisions] += a.n;
    if (a._id.held && a._id.action === 'approve') overturned += a.n;
    if (a._id.held && (a._id.action === 'reject' || a._id.action === 'request_changes')) upheld += a.n;
  }
  const human = Object.values(decisions).reduce((a, b) => a + b, 0);

  // Every day of the period, empty ones included.
  const byDay = new Map<string, Record<string, number>>();
  for (const d of daily) {
    const row = byDay.get(d._id.day) ?? {};
    row[d._id.status] = d.n;
    byDay.set(d._id.day, row);
  }
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' });
  const points = Array.from({ length: days }, (_, i) => {
    const date = fmt.format(new Date(Date.now() - (days - 1 - i) * 86_400_000));
    const row = byDay.get(date) ?? {};
    return { date, approved: row.approved ?? 0, flagged: row.flagged ?? 0, pending_review: row.pending_review ?? 0, rejected: row.rejected ?? 0 };
  });

  const ruleDocs = rules.length ? ((await mongoose.model('ModerationRule').find({ ruleId: { $in: rules.map((r) => r._id) } }).select('ruleId name').lean()) as unknown as { ruleId: string; name: string }[]) : [];
  const names = new Map(ruleDocs.map((r) => [r.ruleId, r.name]));

  return {
    days,
    totals: {
      analyzed: Object.values(status).reduce((a, b) => a + b, 0),
      approved: status.approved,
      flagged: status.flagged,
      pendingReview: status.pending_review,
      rejected: status.rejected,
      changesRequested: status.changes_requested,
      checking: status.checking,
      spam: cat.spam ?? 0,
      abuse: cat.abuse ?? 0,
      banned: cat.banned ?? 0,
      restricted: cat.restricted ?? 0,
      falsePositives,
    },
    rates: {
      approval: share(autoBy.approved?.n ?? 0),
      rejection: share(autoBy.rejected?.n ?? 0),
      flag: share(autoBy.flagged?.n ?? 0),
      manualReview: share((autoBy.flagged?.n ?? 0) + (autoBy.pending_review?.n ?? 0)),
      spam: share(sumOf('spam')),
      abuse: share(sumOf('abuse')),
      banned: share(sumOf('banned')),
      falsePositive: overturned + upheld ? Math.round((overturned / (overturned + upheld)) * 10_000) / 10_000 : null,
    },
    avgProcessingMs: processing[0] ? Math.round(processing[0].avg) : null,
    automated,
    human,
    daily: points,
    moderatorDecisions: decisions,
    categories: categories.map((c) => ({ category: c._id, count: c.n })),
    topRules: rules.map((r) => ({ ruleId: r._id, name: names.get(r._id) ?? r._id, hits: r.n })),
  };
};

// ---------- Audit trail ----------

export const moderationAuditLogs = async (q: { productId?: string; action?: string; actorRole?: string; page: number; limit: number }) => {
  const filter: Record<string, unknown> = {};
  if (q.productId) filter.product = oid(q.productId);
  if (q.action) filter.action = q.action;
  if (q.actorRole) filter.actorRole = q.actorRole;
  const [entries, total] = await Promise.all([historyOf(filter, false, q.limit, (q.page - 1) * q.limit), ModerationAuditLog.countDocuments(filter)]);
  const page = entries;
  const raw = (await ModerationAuditLog.find({ _id: { $in: page.map((e) => e.id) } }).select('product seller actor').lean()) as unknown as { _id: Id; product: Id | null; seller: Id | null; actor: Id | null }[];
  const meta = new Map(raw.map((r) => [String(r._id), r]));
  const products = (await Product.find({ _id: { $in: raw.map((r) => r.product).filter(Boolean) } }).select('title').lean()) as unknown as { _id: Id; title: string }[];
  const titles = new Map(products.map((p) => [String(p._id), p.title]));
  const logs: BeforeJson<ModerationAuditEntry>[] = page.map((e) => {
    const m = meta.get(e.id);
    return {
      ...e,
      productId: m?.product ? String(m.product) : null,
      productTitle: m?.product ? (titles.get(String(m.product)) ?? '(deleted product)') : '',
      sellerId: m?.seller ? String(m.seller) : null,
      actorId: m?.actor ? String(m.actor) : null,
    };
  });
  return { logs, page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)) };
};

// ---------- Sellers ----------

export const sellerListings = async (sellerId: string, q: { status: 'all' | 'attention' | ModerationStatus; page: number; limit: number }) => {
  const seller = oid(sellerId);
  const filter: Record<string, unknown> = { seller, 'moderation.status': { $exists: true } };
  if (q.status === 'attention') filter['moderation.status'] = { $in: SELLER_ATTENTION };
  else if (q.status !== 'all') filter['moderation.status'] = q.status;
  const [docs, total, grouped] = await Promise.all([
    Product.find(filter).sort({ updatedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select('title image category moderation').lean() as unknown as Promise<{ _id: Id; title: string; image?: string; category: string; moderation: { status: ModerationStatus } }[]>,
    Product.countDocuments(filter),
    Product.aggregate<{ _id: ModerationStatus; n: number }>([{ $match: { seller, 'moderation.status': { $exists: true } } }, { $group: { _id: '$moderation.status', n: { $sum: 1 } } }]),
  ]);
  const records = (await ListingModeration.find({ product: { $in: docs.map((d) => d._id) } }).select('product reasons feedback updatedAt').lean()) as unknown as { product: Id; reasons: SellerModerationReason[]; feedback: string; updatedAt: Date }[];
  const byProduct = new Map(records.map((r) => [String(r.product), r]));
  const listings: BeforeJson<SellerModerationListing>[] = docs.map((d) => ({
    productId: String(d._id),
    title: d.title,
    image: d.image ?? '',
    category: d.category,
    moderation: sellerSummary(d.moderation.status, byProduct.get(String(d._id)) ? { status: d.moderation.status, ...byProduct.get(String(d._id))! } : null),
  }));
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ModerationStatus, number>;
  for (const g of grouped) counts[g._id] = g.n;
  return { listings, page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)), counts: { attention: SELLER_ATTENTION.reduce((n, s) => n + counts[s], 0), ...counts } };
};

export const sellerListingDetail = async (sellerId: string, productId: string) => {
  // Someone else's product looks "not found".
  const product = (await Product.findOne({ _id: productId, seller: oid(sellerId) }).select('title image category moderation').lean()) as unknown as {
    _id: Id;
    title: string;
    image?: string;
    category: string;
    moderation?: { status?: ModerationStatus };
  } | null;
  if (!product) return null;
  const record = (await ListingModeration.findOne({ product: product._id }).select('reasons feedback updatedAt status').lean()) as unknown as { status: ModerationStatus; reasons: SellerModerationReason[]; feedback: string; updatedAt: Date } | null;
  const status = product.moderation?.status ?? 'approved';
  // The latest background check (docs/AI_MODERATION_QUEUE.md): its state only, never scores or AI findings.
  const job = (await ModerationJob.findOne({ product: product._id }).sort({ queuedAt: -1 }).select('status moderationType queuedAt completedAt').lean()) as unknown as {
    status: ModerationJobStatus;
    moderationType: ModerationJobType;
    queuedAt: Date;
    completedAt: Date | null;
  } | null;
  return {
    listing: { productId: String(product._id), title: product.title, image: product.image ?? '', category: product.category, moderation: sellerSummary(status, record) },
    history: await historyOf({ product: product._id }, true),
    check: job ? { status: job.status, moderationType: job.moderationType, queuedAt: job.queuedAt.toISOString(), completedAt: iso(job.completedAt) } : null,
  };
};

// ---------- Rules ----------

export const ruleStats = async () => {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const [hits, outcomes] = await Promise.all([
    ModerationAuditLog.aggregate<{ _id: string; hits: number; listings: Id[] }>([
      { $match: { action: 'auto_decision', at: { $gte: since } } },
      { $unwind: '$ruleIds' },
      { $group: { _id: '$ruleIds', hits: { $sum: 1 }, listings: { $addToSet: '$product' } } },
    ]),
    ListingModeration.aggregate<{ _id: string; overturned: number; upheld: number }>([
      { $match: { decidedBy: 'admin' } },
      { $unwind: '$hits' },
      { $match: { 'hits.appliedAction': { $ne: 'allow' } } },
      {
        $group: {
          _id: '$hits.ruleId',
          overturned: { $sum: { $cond: ['$falsePositive', 1, 0] } },
          upheld: { $sum: { $cond: [{ $in: ['$status', ['rejected', 'changes_requested']] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const out = new Map<string, NonNullable<RuleJson['stats']>>();
  for (const h of hits) out.set(h._id, { hits: h.hits, listings: h.listings.length, overturned: 0, upheld: 0 });
  for (const o of outcomes) out.set(o._id, { ...(out.get(o._id) ?? { hits: 0, listings: 0 }), overturned: o.overturned, upheld: o.upheld });
  return out;
};

export const ruleJson = (r: Lean, stats?: RuleJson['stats']): BeforeJson<RuleJson> => ({
  id: String(r._id),
  ruleId: r.ruleId as string,
  name: r.name as string,
  category: r.category as RuleJson['category'],
  description: (r.description as string) ?? '',
  severity: r.severity as RuleJson['severity'],
  detectionType: r.detectionType as RuleJson['detectionType'],
  analyzer: (r.analyzer as RuleJson['analyzer']) ?? null,
  keywords: (r.keywords as string[]) ?? [],
  patterns: (r.patterns as string[]) ?? [],
  exceptions: (r.exceptions as string[]) ?? [],
  productTypes: (r.productTypes as string[]) ?? [],
  contextCategories: (r.contextCategories as string[]) ?? [],
  fields: (r.fields as RuleJson['fields']) ?? [],
  threshold: r.threshold as number,
  action: r.action as RuleJson['action'],
  enabled: Boolean(r.enabled),
  system: Boolean(r.system),
  protected: Boolean(r.protected),
  archived: Boolean(r.archived),
  policyReference: (r.policyReference as string) ?? '',
  sellerMessage: (r.sellerMessage as string) ?? '',
  requirements: (r.requirements as RuleJson['requirements']) ?? null,
  createdBy: r.createdBy ? String(r.createdBy) : null,
  updatedBy: r.updatedBy ? String(r.updatedBy) : null,
  createdAt: r.createdAt as Date,
  updatedAt: r.updatedAt as Date,
  ...(stats && { stats }),
});
