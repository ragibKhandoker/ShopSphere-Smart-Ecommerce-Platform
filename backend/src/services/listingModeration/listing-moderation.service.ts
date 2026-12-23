// Listing moderation (docs/LISTING_MODERATION.md): the moderation engine applied to product saves.
//
//   createProduct / updateProduct
//     └─ moderateBeforeSave(product)   deterministic rules, synchronously (a few ms and 3 small queries)
//          sets product.moderation = { status, rev }       ← what the shop filters on (models/Product.js LIVE)
//     └─ product.save()
//     └─ recordModeration(pending)     the report (ListingModeration), the audit entry, the seller's notification,
//                                      and the background job when the AI provider is to look at it (worker.ts),
//                                      recorded as a ModerationJob (docs/AI_MODERATION_QUEUE.md)
//
// Only sellers' listings are moderated, and only when they are created or a moderated field changes (title,
// description, category, brand, tags, highlights, SKU, prices, photos). Admins' own products and admins' edits are
// not: admins decide on the moderation dashboard. Nothing a request sends can set a moderation status.

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import type { ModerationCategory, ModerationHit, ModerationJobType, ModerationStatus, SellerModerationReason, SellerModerationSummary } from '@shopsphere/shared';
import { aiModerationConfig } from '../../config/aiModeration.ts';
import { listingModerationConfig } from '../../config/listingModeration.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import ModerationAuditLog, { MODERATION_AUDIT_ACTIONS } from '../../models/ModerationAuditLog.ts';
import Product, { MODERATED_FIELDS } from '../../models/Product.js';
import { listingNotice, type ListingNoticeKind } from '../../views/notifications/index.ts';
import { tell } from '../noticeDelivery.ts';
import { buildContext, descriptionHash, imageHash, textHash } from './context.ts';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import { priceAnomalyConfig } from '../../config/priceAnomaly.ts';
import PriceAnomaly from '../../models/PriceAnomaly.ts';
import { analyzePrice, type PriceAnalysisResult } from '../priceAnomaly/priceAnomalyDetection.service.ts';
import { savePriceAnalysis } from '../priceAnomaly/priceAnomalyRecords.service.ts';
import { aiReviewProvider } from './aiModeration.service.ts';
import { PHOTO_ANALYZERS, REVIEW_ANALYZERS, STATUS_MESSAGES, decide, isAsyncRule, runRules, sellerReasons, type EngineConfig, type ListingInput, type RuleConfig } from './engine.ts';
import { finalStatus, priorityNumber, recordInstantCheck, recordQueuedJob, reviewHash, saveJobId, unifiedRisk, type UnifiedRisk } from './moderationOrchestrator.service.ts';
import { moderationProvider } from './provider.ts';
import { loadRules } from './rules.ts';

type Doc = InstanceType<typeof Product>;
type Id = mongoose.Types.ObjectId | string;

/** Statuses that keep a listing out of the shop until something changes. */
export const HELD: ModerationStatus[] = ['flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'];
/** The seller may edit these to have them checked again. */
const RESUBMITTABLE: ModerationStatus[] = ['flagged', 'pending_review', 'rejected', 'changes_requested'];

export const engineConfig = (): EngineConfig => {
  const c = listingModerationConfig();
  return { autoApproveThreshold: c.autoApproveThreshold, manualReviewEnabled: c.manualReviewEnabled };
};

export const newRevision = () => crypto.randomBytes(8).toString('hex');

interface ProductLike {
  title?: unknown;
  brand?: unknown;
  category?: unknown;
  subcategory?: unknown;
  sku?: unknown;
  shortDescription?: unknown;
  description?: unknown;
  highlights?: unknown;
  tags?: unknown;
  price?: unknown;
  oldPrice?: unknown;
  image?: unknown;
  images?: unknown;
}

/** A product (document or lean) as the engine reads it. */
export const listingInputOf = (p: ProductLike): ListingInput => {
  const images = (Array.isArray(p.images) ? p.images : []) as { secure_url?: string; provider?: string; public_id?: string }[];
  return {
    title: String(p.title ?? ''),
    brand: String(p.brand ?? ''),
    category: String(p.category ?? ''),
    subcategory: String(p.subcategory ?? ''),
    sku: String(p.sku ?? ''),
    shortDescription: String(p.shortDescription ?? ''),
    description: String(p.description ?? ''),
    highlights: Array.isArray(p.highlights) ? p.highlights.map(String) : [],
    tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
    price: Number(p.price) || 0,
    oldPrice: p.oldPrice == null ? null : Number(p.oldPrice),
    images: images.length
      ? images.map((i) => ({ url: String(i.secure_url ?? ''), provider: String(i.provider ?? 'external'), publicId: String(i.public_id ?? '') }))
      : p.image
        ? [{ url: String(p.image), provider: 'external', publicId: '' }]
        : [],
  };
};

const aiRule = (rules: readonly RuleConfig[], analyzer: 'ai_text' | 'ai_image') => rules.some((r) => r.analyzer === analyzer);

export interface PendingModeration {
  productId: Id;
  sellerId: Id | null;
  title: string;
  status: ModerationStatus;
  previousStatus: ModerationStatus | null;
  score: number;
  hits: ModerationHit[];
  reasons: SellerModerationReason[];
  rev: string;
  textHash: string;
  imageHash: string;
  descriptionHash: string;
  provider: string;
  providerState: 'not_used' | 'pending' | 'ok' | 'skipped';
  job: boolean;
  /** What the job sends to the provider. */
  jobText: boolean;
  jobImages: boolean;
  /** Copied-photo detection compares the photos in the background. */
  jobPhotos: boolean;
  /** The AI product review reads the listing in the background (docs/AI_MODERATION_QUEUE.md). */
  jobReview: boolean;
  /** What the AI review reads, hashed (moderationOrchestrator reviewHash). */
  reviewHash: string;
  /** Why it is checked: a new listing, an edit, or a resubmission after a hold. */
  moderationType: ModerationJobType;
  /** The unified risk of what was found while saving. */
  risk: UnifiedRisk;
  /** Earlier provider answers (and photo comparisons, AI reviews) that still hold (same text / same photos). */
  aiChecked: { text: boolean; images: boolean; photos: boolean; review: boolean };
  firstCheck: boolean;
  wasApproved: boolean;
  resubmitted: boolean;
  processingMs: number;
  actorId: Id | null;
  /** Odd-price detection (docs/PRICE_ANOMALY.md): the analysis, stored with the alert after the save. */
  price?: { result: PriceAnalysisResult; explanation: string; category: string; categoryId: Id | null; oldPrice: number | null };
}

/** Does this save need a check? A seller's product, new or with a moderated field changed. */
export const needsModeration = (product: Doc, actorRole: string) => {
  if (!listingModerationConfig().enabled || actorRole !== 'seller' || !product.seller) return false;
  return product.isNew || MODERATED_FIELDS.some((f) => product.isModified(f));
};

/**
 * Checks the listing as it is about to be saved and sets product.moderation. Returns what recordModeration writes
 * after the save, or null when no check was needed. Throws only for database errors (the save then doesn't happen).
 */
/**
 * Odd-price detection (docs/PRICE_ANOMALY.md) for the engine context. A price an admin already approved (or marked a
 * false positive) is not held again when the seller edits something else.
 */
const priceContext = async (product: Doc, input: ListingInput, rules: readonly RuleConfig[], previousPrice: number | null, explanation: string) => {
  const cfg = priceAnomalyConfig();
  if (!cfg.enabled || !rules.some((r) => r.enabled && !r.archived && (r.analyzer === 'price_risk_high' || r.analyzer === 'price_risk_medium'))) return null;
  const [result, decided] = await Promise.all([
    analyzePrice({
      productId: product._id,
      sellerId: product.seller as Id,
      title: input.title,
      brand: input.brand,
      brandId: (product.get('brandId') as Id | null) ?? null,
      categoryId: (product.get('categoryId') as Id | null) ?? null,
      category: input.category,
      subcategory: input.subcategory,
      highlights: input.highlights,
      price: input.price,
      oldPrice: input.oldPrice,
      previousPrice: product.isNew ? null : previousPrice,
      explained: Boolean(explanation),
    }),
    product.isNew ? null : (PriceAnomaly.findOne({ product: product._id, reviewStatus: { $in: ['approved', 'false_positive'] } }).select('listedPrice').lean() as unknown as Promise<{ listedPrice: number } | null>),
  ]);
  const cleared = Boolean(decided && decided.listedPrice === input.price);
  return {
    result,
    ctx: {
      ...result,
      // Cleared by an admin: the rules see a normal price.
      riskScore: cleared ? 0 : result.riskScore,
      explained: Boolean(explanation),
      mediumScore: cfg.thresholds.medium,
      highScore: cfg.thresholds.high,
      allowMediumWithExplanation: cfg.allowMediumWithExplanation,
    },
  };
};

export const moderateBeforeSave = async (
  product: Doc,
  { actorRole, actorId, previousPrice = null, priceExplanation = '' }: { actorRole: string; actorId: Id | null; previousPrice?: number | null; priceExplanation?: string },
): Promise<PendingModeration | null> => {
  if (!needsModeration(product, actorRole)) return null;
  const started = performance.now();
  const input = listingInputOf(product as unknown as ProductLike);
  const isNew = product.isNew;
  const previousStatus = ((product.get('moderation.status') as ModerationStatus | undefined) ?? null) as ModerationStatus | null;
  // Suspended by an admin (docs/AI_MODERATION_QUEUE.md): the seller's edits are saved, but only an admin brings it back.
  if (previousStatus === 'suspended') return null;
  const [rules, baseCtx, previous] = await Promise.all([
    loadRules(),
    buildContext(input, { productId: product._id, sellerId: product.seller as Id, categoryId: product.categoryId }),
    isNew
      ? null
      : (ListingModeration.findOne({ product: product._id }).select('hits textHash imageHash reviewHash aiChecked').lean() as unknown as Promise<{
          hits: ModerationHit[];
          textHash: string;
          imageHash: string;
          reviewHash?: string;
          aiChecked?: { text?: boolean; images?: boolean; photos?: boolean; review?: boolean };
        } | null>),
  ]);

  const price = await priceContext(product, input, rules, previousPrice, priceExplanation);
  const ctx = price ? { ...baseCtx, priceAnalysis: price.ctx } : baseCtx;

  const hashes = { textHash: textHash(input), imageHash: imageHash(input), descriptionHash: descriptionHash(input) };
  const config = listingModerationConfig();
  const provider = moderationProvider();
  // The provider's earlier answers still hold for what didn't change: never ask twice for the same text or photos.
  const reuseText = Boolean(previous?.aiChecked?.text && previous.textHash === hashes.textHash);
  const reuseImages = Boolean(previous?.aiChecked?.images && previous.imageHash === hashes.imageHash);
  // Copied-photo matches (docs/COPIED_PHOTOS.md) still hold for the same photos.
  const reusePhotos = Boolean(previous?.aiChecked?.photos && previous.imageHash === hashes.imageHash);
  // The AI review (docs/AI_MODERATION_QUEUE.md) still holds for exactly the same content.
  const contentHash = reviewHash(input, baseCtx.categoryPath);
  const reuseReview = Boolean(previous?.aiChecked?.review && previous.reviewHash === contentHash);
  const reused = (previous?.hits ?? []).filter(
    (h) => (h.source === 'ai_text' && reuseText) || (h.source === 'ai_image' && reuseImages) || (h.source === 'image_hash' && reusePhotos) || (h.source === 'ai_review' && reuseReview),
  );

  const hits = [...runRules(input, rules, ctx, (r) => !isAsyncRule(r)), ...reused];
  const decision = decide(hits, engineConfig());

  const wantsText = Boolean(provider) && aiRule(rules, 'ai_text') && !reuseText;
  const wantsImages = Boolean(provider) && config.imageCheckEnabled && aiRule(rules, 'ai_image') && input.images.length > 0 && !reuseImages;
  const wantsPhotos = imageHashingConfig().enabled && rules.some((r) => r.enabled && !r.archived && r.analyzer && PHOTO_ANALYZERS.has(r.analyzer)) && input.images.length > 0 && !reusePhotos;
  // The provider only matters while the listing could still be published; a rejected or reviewed one waits for a person.
  // Photos are compared either way, so admins see copied photos of every listing.
  const couldPublish = decision.status === 'approved' || decision.status === 'flagged';
  const jobText = couldPublish && wantsText;
  const jobImages = couldPublish && wantsImages;
  // The AI review also reads listings already held for review, so the admin sees its findings; not rejected ones.
  const jobReview =
    Boolean(aiReviewProvider()) && rules.some((r) => r.enabled && !r.archived && r.analyzer && REVIEW_ANALYZERS.has(r.analyzer)) && !reuseReview && decision.status !== 'rejected';
  const job = jobText || jobImages || wantsPhotos || jobReview;
  const risk = unifiedRisk(hits, undefined);
  // Decided now: a HIGH / CRITICAL risk is never approved automatically.
  const status: ModerationStatus = job && decision.status === 'approved' ? 'checking' : finalStatus(decision.status, risk.level, false);
  const resubmitted = !isNew && previousStatus !== null && RESUBMITTABLE.includes(previousStatus);

  const rev = newRevision();
  product.set('moderation', { status, rev, checkedAt: new Date() });
  return {
    productId: product._id,
    sellerId: (product.seller as Id) ?? null,
    title: input.title,
    status,
    previousStatus,
    score: decision.score,
    hits,
    reasons: sellerReasons(hits, rules),
    rev,
    ...hashes,
    provider: provider?.name ?? 'rules',
    providerState: jobText || jobImages ? 'pending' : provider ? (reused.length ? 'ok' : 'skipped') : 'not_used',
    job,
    jobText,
    jobImages,
    jobPhotos: wantsPhotos,
    jobReview,
    reviewHash: reuseReview ? contentHash : (previous?.reviewHash ?? ''),
    moderationType: isNew ? 'create' : resubmitted ? 'resubmit' : 'update',
    risk,
    aiChecked: { text: reuseText, images: reuseImages, photos: reusePhotos, review: reuseReview },
    firstCheck: isNew,
    // A product from before moderation (no status) was on sale: it counts as approved.
    wasApproved: !isNew && (previousStatus === 'approved' || previousStatus === null),
    resubmitted,
    processingMs: Math.round(performance.now() - started),
    actorId,
    ...(price && {
      price: { result: price.result, explanation: priceExplanation, category: input.category, categoryId: (product.get('categoryId') as Id | null) ?? null, oldPrice: input.oldPrice },
    }),
  };
};

// ---------- After the save ----------

const severityOf = (hits: readonly ModerationHit[]) => {
  const order = ['low', 'medium', 'high', 'critical'];
  return hits.reduce<string | null>((top, h) => (!top || order.indexOf(h.severity) > order.indexOf(top) ? h.severity : top), null);
};

const noticeKind = (status: ModerationStatus, previous: ModerationStatus | null): ListingNoticeKind | null => {
  if (status === 'suspended') return 'suspended';
  // The check started: news for a new listing and a resubmission only (recordModeration), never for each edit.
  if (status === 'checking') return 'checking';
  if (status === 'rejected') return 'rejected';
  if (status === 'changes_requested') return 'changes_requested';
  if (status === 'pending_review' || status === 'flagged') return 'in_review';
  // An approval is news only after the listing was held back.
  if (status === 'approved' && previous && HELD.includes(previous)) return 'approved';
  return null;
};

/** Tells the seller, once per listing version and status (the key makes a repeat a no-op). Never throws. */
export const notifySeller = async (p: { productId: Id; sellerId: Id | null; title: string }, status: ModerationStatus, previous: ModerationStatus | null, key: string, reason = '') => {
  const kind = noticeKind(status, previous);
  if (!kind || !p.sellerId) return;
  try {
    await tell(p.sellerId, `listing:${p.productId}:${kind}:${key}`, listingNotice({ id: String(p.productId), title: p.title }, kind, reason));
  } catch (err) {
    console.error('[moderation] notification not sent:', (err as Error).message);
  }
};

export const writeAudit = (entry: {
  product?: Id | null;
  seller?: Id | null;
  actor?: Id | null;
  actorRole: 'system' | 'admin' | 'seller';
  action: (typeof MODERATION_AUDIT_ACTIONS)[number];
  previousStatus?: ModerationStatus | null;
  newStatus?: ModerationStatus | null;
  reason?: string;
  sellerReason?: string;
  ruleIds?: string[];
  categories?: ModerationCategory[];
  processingMs?: number | null;
  rule?: Id | null;
  photoMatch?: Id | null;
}) =>
  ModerationAuditLog.create({ at: new Date(), ...entry } as Record<string, unknown>).catch((err: Error) => {
    console.error('[moderation] audit entry not saved:', err.message);
    return null;
  });

/** Decided ("auto_decision") as opposed to still being checked. */
const isFinal = (status: ModerationStatus) => status !== 'checking';

/** Writes the report, the audit trail and the seller's notification; queues the background check. */
export const recordModeration = async (p: PendingModeration) => {
  const now = new Date();
  await ListingModeration.updateOne(
    { product: p.productId },
    {
      $set: {
        seller: p.sellerId,
        status: p.status,
        score: p.score,
        categories: [...new Set(p.hits.filter((h) => h.appliedAction !== 'allow').map((h) => h.category))],
        severity: severityOf(p.hits.filter((h) => h.appliedAction !== 'allow')),
        hits: p.hits,
        reasons: p.reasons,
        provider: p.provider,
        providerState: p.providerState,
        providerError: null,
        requiresManualReview: p.status === 'pending_review' || p.status === 'flagged',
        decidedBy: 'system',
        autoStatus: isFinal(p.status) ? p.status : null,
        falsePositive: false,
        reviewedBy: null,
        reviewedAt: null,
        // The admin's words were about the version before.
        feedback: '',
        rev: p.rev,
        textHash: p.textHash,
        imageHash: p.imageHash,
        aiChecked: p.aiChecked,
        reviewHash: p.reviewHash,
        riskScore: p.risk.score,
        riskLevel: p.risk.level,
        descriptionHash: p.descriptionHash,
        wasApproved: p.wasApproved,
        firstCheck: p.firstCheck,
        processingMs: p.processingMs,
        submittedAt: now,
        checkedAt: isFinal(p.status) ? now : null,
        job: {
          due: p.job,
          text: p.jobText,
          images: p.jobImages,
          photos: p.jobPhotos,
          review: p.jobReview,
          jobId: p.job ? saveJobId(p.productId, p.rev) : null,
          priority: priorityNumber(p.moderationType),
          attempts: 0,
          retryAt: p.job ? now : null,
          lockedUntil: null,
          lockToken: null,
          lastError: null,
        },
      },
    },
    { upsert: true },
  );
  if (p.resubmitted) {
    await writeAudit({ product: p.productId, seller: p.sellerId, actor: p.actorId, actorRole: 'seller', action: 'resubmit', previousStatus: p.previousStatus, newStatus: p.status, sellerReason: 'You edited the listing; it was checked again.' });
  }
  if (isFinal(p.status)) {
    const ruleIds = p.hits.filter((h) => h.appliedAction !== 'allow').map((h) => h.ruleId);
    await writeAudit({
      product: p.productId,
      seller: p.sellerId,
      actorRole: 'system',
      action: 'auto_decision',
      previousStatus: p.previousStatus,
      newStatus: p.status,
      reason: p.hits.filter((h) => h.appliedAction !== 'allow').map((h) => `${h.ruleId}: ${h.reason}`).join(' · ').slice(0, 1900),
      sellerReason: p.reasons.filter((r) => r.message).map((r) => r.message).join(' ').slice(0, 1900),
      ruleIds,
      categories: [...new Set(p.hits.filter((h) => h.appliedAction !== 'allow').map((h) => h.category))],
      processingMs: p.processingMs,
    });
    await notifySeller(p, p.status, p.previousStatus, p.rev);
  }
  if (p.job) {
    await recordQueuedJob({
      productId: p.productId,
      sellerId: p.sellerId,
      rev: p.rev,
      type: p.moderationType,
      parts: { text: p.jobText, images: p.jobImages, photos: p.jobPhotos, review: p.jobReview },
      requestedBy: p.actorId,
    });
    if (p.status === 'checking' && (p.firstCheck || p.resubmitted)) await notifySeller(p, 'checking', p.previousStatus, p.rev);
    const { kickModerationWorker } = await import('./worker.ts');
    kickModerationWorker();
  } else {
    await recordInstantCheck({
      productId: p.productId,
      sellerId: p.sellerId,
      title: p.title,
      rev: p.rev,
      type: p.moderationType,
      status: p.status,
      hits: p.hits,
      risk: p.risk,
      aiState: aiModerationConfig().enabled ? (p.aiChecked.review ? 'cached' : 'skipped') : 'not_used',
      durationMs: p.processingMs,
    });
  }
  if (p.price) await savePriceAnalysis({ productId: p.productId, sellerId: p.sellerId, ...p.price });
};

// ---------- What sellers see ----------

export interface ModerationRecordLike {
  status: ModerationStatus;
  reasons?: SellerModerationReason[];
  feedback?: string;
  updatedAt?: Date | string | null;
}

export const sellerSummary = (status: ModerationStatus, record: ModerationRecordLike | null): SellerModerationSummary => ({
  status,
  message: STATUS_MESSAGES[status],
  // An approved listing shows its warnings as tips; a held one, what to fix.
  reasons: (record?.reasons ?? []).map((r) => ({ category: r.category, message: r.message, policyReference: r.policyReference ?? '', requirements: r.requirements ?? null })),
  feedback: record?.feedback ?? '',
  canResubmit: RESUBMITTABLE.includes(status),
  updatedAt: record?.updatedAt ? new Date(record.updatedAt).toISOString() : null,
});

/** The summaries of several products of one seller, by product id. Products from before moderation have none. */
export const summariesFor = async (products: { _id: unknown; moderation?: { status?: ModerationStatus } | null }[]) => {
  const ids = products.filter((p) => p.moderation?.status).map((p) => p._id);
  const records = ids.length
    ? ((await ListingModeration.find({ product: { $in: ids } } as Record<string, unknown>).select('product status reasons feedback updatedAt').lean()) as unknown as (ModerationRecordLike & { product: unknown })[])
    : [];
  const byProduct = new Map(records.map((r) => [String(r.product), r]));
  const out = new Map<string, SellerModerationSummary>();
  for (const p of products) {
    const status = p.moderation?.status;
    if (status) out.set(String(p._id), sellerSummary(status, byProduct.get(String(p._id)) ?? null));
  }
  return out;
};
