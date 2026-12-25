// The background check of listings by the AI providers (docs/LISTING_MODERATION.md, docs/AI_MODERATION_QUEUE.md).
// No Redis in this project: the queue is ListingModeration.job (each check also has a ModerationJob record), worked
// by every server instance and by `npm run worker:moderation` safely:
//   - highest priority first (job.priority), then the longest waiting;
//   - a listing is claimed atomically (lockToken, lockedUntil), so two servers never check it at once;
//   - the result is only saved for the listing version it was made for (rev) and while the claim holds: a newer
//     edit or an admin's decision meanwhile makes it a no-op (idempotent);
//   - transient provider errors are retried with backoff (LISTING_MODERATION_MAX_RETRIES); after the last try the
//     listing is decided by the deterministic rules alone, and a risky one goes to review: never published unchecked;
//   - a listing waiting for its check is hidden (status checking), so nothing is published before it finishes;
//   - a check that keeps crashing leaves the queue after MODERATION_JOB_MAX_ATTEMPTS (FAILED, dead letter) and the
//     listing waits for an admin.

import crypto from 'node:crypto';
import type { AiCheckState, AiReview, ModerationHit, ModerationStatus } from '@shopsphere/shared';
import { aiModerationConfig } from '../../config/aiModeration.ts';
import { listingModerationConfig } from '../../config/listingModeration.ts';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import Product from '../../models/Product.js';
import { checkListingPhotos, processImageHashQueue } from '../imageHashing/copied-photo-detection.service.ts';
import { productsChanged } from '../productEvents.ts';
import { clearRecommendationCache } from '../recommendations.ts';
import { buildContext, imageHash, textHash } from './context.ts';
import { AiReviewError, aiReviewProvider, reviewCost } from './aiModeration.service.ts';
import { PHOTO_ANALYZERS, REVIEW_ANALYZERS, decide, runRules, sellerReasons, type ProviderScore } from './engine.ts';
import { engineConfig, listingInputOf, notifySeller, writeAudit } from './listing-moderation.service.ts';
import { ProviderError, moderationProvider, providerText } from './provider.ts';
import {
  NO_AI_USAGE,
  cachedReview,
  countCheck,
  failJob,
  finalStatus,
  markCancelled,
  markProcessing,
  markRetrying,
  monitorQueue,
  recordResult,
  reviewHash,
  unifiedRisk,
  type AiUsageRecord,
  type UnifiedRisk,
} from './moderationOrchestrator.service.ts';
import { loadRules } from './rules.ts';

interface JobDoc {
  _id: unknown;
  product: unknown;
  seller: unknown;
  status: ModerationStatus;
  rev: string;
  hits: ModerationHit[];
  wasApproved: boolean;
  submittedAt: Date;
  aiChecked?: { text?: boolean; images?: boolean; photos?: boolean; review?: boolean };
  job: { attempts: number; lockToken: string | null; text?: boolean; images?: boolean; photos?: boolean; review?: boolean; fresh?: boolean; jobId?: string | null };
}

const backoffMs = (attempt: number) => Math.min(10 * 60_000, 5000 * 2 ** attempt);
const SEVERITY = ['low', 'medium', 'high', 'critical'];
const severityOf = (hits: readonly ModerationHit[]) => hits.reduce<string | null>((top, h) => (!top || SEVERITY.indexOf(h.severity) > SEVERITY.indexOf(top) ? h.severity : top), null);

/** How long a worker may hold a listing: enough for the AI review's timeout too. */
const lockMs = () => {
  const ai = aiModerationConfig();
  return Math.max(listingModerationConfig().lockMs, ai.enabled ? ai.timeoutMs + 30_000 : 0);
};

/** Takes the next due listing (highest priority, then the longest waiting), or null. */
const claim = async () => {
  const now = new Date();
  const token = crypto.randomBytes(12).toString('hex');
  const doc = (await ListingModeration.findOneAndUpdate(
    { 'job.due': true, 'job.retryAt': { $lte: now }, $or: [{ 'job.lockedUntil': null }, { 'job.lockedUntil': { $lt: now } }] },
    { $set: { 'job.lockedUntil': new Date(now.getTime() + lockMs()), 'job.lockToken': token } },
    { sort: { 'job.priority': 1, 'job.retryAt': 1 }, returnDocument: 'after' },
  ).lean()) as unknown as JobDoc | null;
  return doc ? { doc, token } : null;
};

interface Outcome {
  status: ModerationStatus;
  hits: ModerationHit[];
  providerState: 'ok' | 'failed' | 'not_used';
  providerError: string | null;
  reasons: ReturnType<typeof sellerReasons>;
  score: number;
  risk: UnifiedRisk;
  aiState: AiCheckState;
  aiReview: AiReview | null;
  aiError: string | null;
  aiUsage: AiUsageRecord;
  contentHash: string;
}

/**
 * Saves the outcome for the version that was checked. false: the listing changed or was decided meanwhile, so
 * nothing was written.
 */
const finish = async (doc: JobDoc, token: string, outcome: Outcome) => {
  const now = new Date();
  const held = outcome.hits.filter((h) => h.appliedAction !== 'allow');
  const saved = await ListingModeration.updateOne(
    { _id: doc._id, rev: doc.rev, 'job.lockToken': token },
    {
      $set: {
        status: outcome.status,
        score: outcome.score,
        hits: outcome.hits,
        reasons: outcome.reasons,
        categories: [...new Set(held.map((h) => h.category))],
        severity: severityOf(held),
        providerState: outcome.providerState,
        providerError: outcome.providerError,
        requiresManualReview: outcome.status === 'pending_review' || outcome.status === 'flagged',
        autoStatus: outcome.status,
        checkedAt: now,
        processingMs: now.getTime() - new Date(doc.submittedAt).getTime(),
        'job.due': false,
        'job.lockedUntil': null,
        'job.lockToken': null,
      },
    },
  );
  if (!saved.modifiedCount) return false;
  await Product.updateOne({ _id: doc.product, 'moderation.rev': doc.rev }, { $set: { 'moderation.status': outcome.status, 'moderation.checkedAt': now } });
  if (outcome.status === 'approved') {
    clearRecommendationCache();
    // On sale (again): a price or stock change made while it was being checked is told now.
    void productsChanged([String(doc.product)]);
  }
  const product = (await Product.findById(doc.product).select('title').lean()) as unknown as { title: string } | null;
  const aiNote = outcome.aiState === 'failed' || outcome.aiState === 'refused' ? `AI review unavailable: ${outcome.aiError}` : '';
  await writeAudit({
    product: doc.product as string,
    seller: doc.seller as string,
    actorRole: 'system',
    action: 'auto_decision',
    previousStatus: doc.status,
    newStatus: outcome.status,
    reason:
      [`Risk ${outcome.risk.score}/100 (${outcome.risk.level}).`, ...held.map((h) => `${h.ruleId}: ${h.reason}`), aiNote, outcome.providerError ? `Provider unavailable: ${outcome.providerError}` : '']
        .filter(Boolean)
        .join(' · ')
        .slice(0, 1900),
    sellerReason: outcome.reasons.map((r) => r.message).join(' ').slice(0, 1900),
    ruleIds: held.map((h) => h.ruleId),
    categories: [...new Set(held.map((h) => h.category))],
    processingMs: now.getTime() - new Date(doc.submittedAt).getTime(),
  });
  await recordResult({
    productId: doc.product,
    sellerId: (doc.seller as string) ?? null,
    title: product?.title ?? 'A listing',
    rev: doc.rev,
    jobId: doc.job.jobId ?? null,
    status: outcome.status,
    hits: outcome.hits,
    risk: outcome.risk,
    aiState: outcome.aiState,
    aiReview: outcome.aiReview,
    aiError: outcome.aiError,
    aiUsage: outcome.aiUsage,
    contentHash: outcome.contentHash,
    durationMs: now.getTime() - new Date(doc.submittedAt).getTime(),
  });
  // Waiting for a check isn't "held back" for the seller: only real holds and their approvals are news.
  await notifySeller({ productId: doc.product as string, sellerId: (doc.seller as string) ?? null, title: product?.title ?? 'Your product' }, outcome.status, doc.status === 'checking' ? null : doc.status, doc.rev);
  return true;
};

/** Leaves the job for a later try after a temporary failure. */
const retryLater = async (doc: JobDoc, token: string, attempts: number, error: string, aiFailed: boolean) => {
  const retryAt = new Date(Date.now() + backoffMs(attempts));
  await ListingModeration.updateOne(
    { _id: doc._id, rev: doc.rev, 'job.lockToken': token },
    { $set: { 'job.attempts': attempts, 'job.retryAt': retryAt, 'job.lockedUntil': null, 'job.lockToken': null, 'job.lastError': error } },
  );
  await markRetrying(doc.job.jobId, error, retryAt, aiFailed);
};

/** One listing: the providers' views (moderation provider, AI review, photos), merged with the rules, decided again. */
export const checkListing = async (doc: JobDoc, token: string) => {
  const product = await Product.findOne({ _id: doc.product, 'moderation.rev': doc.rev });
  if (!product) {
    // Edited (a newer job exists) or deleted: this job is done.
    await ListingModeration.updateOne({ _id: doc._id, rev: doc.rev, 'job.lockToken': token }, { $set: { 'job.due': false, 'job.lockedUntil': null, 'job.lockToken': null } });
    await markCancelled(doc.job.jobId, 'The listing was edited or deleted before its check');
    return 'stale' as const;
  }
  await markProcessing(doc.job.jobId);
  const config = listingModerationConfig();
  const aiCfg = aiModerationConfig();
  const provider = moderationProvider();
  const reviewer = aiReviewProvider();
  const input = listingInputOf(product as unknown as Parameters<typeof listingInputOf>[0]);
  const rules = await loadRules();
  const ctx = await buildContext(input, { productId: product._id, sellerId: (product.seller as unknown as string) ?? null, categoryId: product.categoryId });
  const attempts = doc.job.attempts + 1;

  // Only what changed is sent: the job says which parts (jobs queued before this field existed ask for both).
  const askText = (doc.job.text ?? true) && rules.some((r) => r.analyzer === 'ai_text');
  const askImages = (doc.job.images ?? true) && config.imageCheckEnabled && rules.some((r) => r.analyzer === 'ai_image') && input.images.length > 0;
  // Copied-photo detection (docs/COPIED_PHOTOS.md): hashes the photos (downloading seller links) and compares them.
  const askPhotos = Boolean(doc.job.photos) && imageHashingConfig().enabled;
  // The AI product review (docs/AI_MODERATION_QUEUE.md).
  const askReview = Boolean(doc.job.review) && Boolean(reviewer) && rules.some((r) => r.enabled && !r.archived && r.analyzer && REVIEW_ANALYZERS.has(r.analyzer));
  // The earlier answers for the part not asked again still hold.
  const kept = (doc.hits ?? []).filter(
    (h) => (h.source === 'ai_text' && !askText) || (h.source === 'ai_image' && !askImages) || (h.source === 'image_hash' && !askPhotos) || (h.source === 'ai_review' && !askReview),
  );
  const photoHits = askPhotos
    ? runRules(input, rules, { ...ctx, photoMatches: await checkListingPhotos(product as unknown as Parameters<typeof checkListingPhotos>[0], doc.rev) }, (r) => Boolean(r.analyzer && PHOTO_ANALYZERS.has(r.analyzer)))
    : [];

  let aiText: ProviderScore[] | null | undefined;
  let aiImages: ProviderScore[] | null | undefined;
  let failure: ProviderError | null = null;
  if (provider) {
    try {
      aiText = askText ? await provider.moderateText(providerText(input)) : undefined;
      aiImages = askImages ? await provider.moderateImages(input.images) : undefined;
    } catch (err) {
      failure = err instanceof ProviderError ? err : new ProviderError('The provider failed', true);
    }
  }
  if (failure?.transient && attempts <= config.maxRetries) {
    await retryLater(doc, token, attempts, failure.message, false);
    return 'retry' as const;
  }

  // The AI review: an earlier review of the same content is reused (of this or any listing).
  const contentHash = reviewHash(input, ctx.categoryPath);
  let aiReview: AiReview | null = null;
  let aiState: AiCheckState = reviewer ? 'skipped' : 'not_used';
  let aiError: string | null = null;
  let aiUsage: AiUsageRecord = { ...NO_AI_USAGE };
  if (askReview && reviewer) {
    const cached = doc.job.fresh ? null : await cachedReview(contentHash);
    if (cached) {
      aiReview = cached;
      aiState = 'cached';
      aiUsage = { ...NO_AI_USAGE, model: reviewer.model, cached: true };
    } else {
      try {
        const r = await reviewer.review({ listing: input, categoryPath: ctx.categoryPath });
        aiReview = r.review;
        aiState = 'ok';
        aiUsage = { model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: reviewCost(r.inputTokens, r.outputTokens), cached: false, durationMs: r.durationMs, calls: 1, failures: 0 };
      } catch (err) {
        const e = err instanceof AiReviewError ? err : new AiReviewError('AI_ERROR', true);
        if (e.transient && attempts <= aiCfg.maxRetries) {
          await retryLater(doc, token, attempts, e.code, true);
          return 'retry' as const;
        }
        aiState = e.code === 'AI_REFUSED' ? 'refused' : 'failed';
        aiError = e.code;
        aiUsage = { ...NO_AI_USAGE, model: reviewer.model, calls: 1, failures: 1 };
      }
    }
  } else if (!askReview && doc.aiChecked?.review && kept.some((h) => h.source === 'ai_review')) {
    aiState = 'cached';
  }
  const reviewMissing = askReview && !aiReview;
  if (reviewMissing) {
    await writeAudit({ product: doc.product as string, seller: doc.seller as string, actorRole: 'system', action: 'provider_failed', previousStatus: doc.status, reason: `AI review: ${aiError} after ${attempts} tr${attempts === 1 ? 'y' : 'ies'}` });
  }

  // The hashes are of the version being checked: the next edit can reuse these answers.
  await ListingModeration.updateOne(
    { _id: doc._id, rev: doc.rev },
    {
      $set: {
        textHash: textHash(input),
        imageHash: imageHash(input),
        'aiChecked.text': Boolean(doc.aiChecked?.text || (provider && askText && !failure)),
        'aiChecked.images': Boolean(doc.aiChecked?.images || (provider && askImages && !failure)),
        'aiChecked.photos': Boolean(doc.aiChecked?.photos || askPhotos),
        'aiChecked.review': Boolean(aiReview) || Boolean(doc.aiChecked?.review && !askReview),
        ...(aiReview && { reviewHash: contentHash }),
      },
    },
  );
  const ai = failure
    ? []
    : runRules(input, rules, { ...ctx, aiText: askText ? (aiText ?? null) : undefined, aiImages: askImages ? (aiImages ?? null) : undefined }, (r) => r.analyzer === 'ai_text' || r.analyzer === 'ai_image');
  const reviewHits = aiReview ? runRules(input, rules, { ...ctx, aiReview }, (r) => Boolean(r.analyzer && REVIEW_ANALYZERS.has(r.analyzer))) : [];
  const hits = [...(doc.hits ?? []).filter((h) => h.source === 'rules'), ...kept, ...ai, ...reviewHits, ...photoHits];
  const decision = decide(hits, engineConfig());
  let status: ModerationStatus = decision.status;
  if (failure) {
    // The moderation provider is out of tries: only a listing the rules found nothing serious in is published;
    // anything of medium risk or more waits for a person.
    const risky = hits.some((h) => SEVERITY.indexOf(h.severity) >= 1);
    if (status === 'approved' && risky) status = 'pending_review';
    await writeAudit({ product: doc.product as string, seller: doc.seller as string, actorRole: 'system', action: 'provider_failed', previousStatus: doc.status, newStatus: status, reason: `${failure.message} after ${attempts} tr${attempts === 1 ? 'y' : 'ies'}` });
  }
  // HIGH / CRITICAL risk, or a required AI review that couldn't be done: never approved automatically.
  const risk = unifiedRisk(hits, aiReview ?? undefined);
  status = finalStatus(status, risk.level, reviewMissing && aiCfg.required);
  await finish(doc, token, {
    status,
    hits,
    providerState: failure ? 'failed' : provider && (askText || askImages) ? 'ok' : 'not_used',
    providerError: failure?.message ?? null,
    reasons: sellerReasons(hits, rules),
    score: decision.score,
    risk,
    aiState,
    aiReview,
    aiError,
    aiUsage,
    contentHash: aiReview && aiState === 'ok' ? contentHash : '',
  });
  return failure || reviewMissing ? ('failed' as const) : ('done' as const);
};

/** Works off due listings, up to `batch`. Returns how many were handled. */
export const processModerationJobs = async (batch = listingModerationConfig().batch) => {
  let handled = 0;
  for (let i = 0; i < batch && !stopping; i++) {
    const next = await claim();
    if (!next) break;
    try {
      const result = await checkListing(next.doc, next.token);
      countCheck(result !== 'failed');
    } catch (err) {
      const message = (err as Error).message?.slice(0, 200) || 'The check failed';
      console.error('[moderation] check failed:', message);
      countCheck(false);
      const attempts = next.doc.job.attempts + 1;
      if (attempts >= aiModerationConfig().jobMaxAttempts) {
        // Dead letter: out of the queue, held for an admin (never published unchecked).
        await failJob(next.doc as Parameters<typeof failJob>[0], next.token, message, attempts).catch(() => {});
        await writeAudit({ product: next.doc.product as string, seller: next.doc.seller as string, actorRole: 'system', action: 'job_failed', previousStatus: next.doc.status, newStatus: 'pending_review', reason: `The check failed ${attempts} times: ${message}` });
      } else {
        // Released for a later try; the listing stays hidden meanwhile.
        const retryAt = new Date(Date.now() + backoffMs(attempts));
        await ListingModeration.updateOne(
          { _id: next.doc._id, 'job.lockToken': next.token },
          { $set: { 'job.lockedUntil': null, 'job.lockToken': null, 'job.retryAt': retryAt, 'job.lastError': message }, $inc: { 'job.attempts': 1 } },
        ).catch(() => {});
        await markRetrying(next.doc.job.jobId, message, retryAt);
      }
    }
    handled++;
  }
  return handled;
};

// ---------- The loop ----------

let timer: ReturnType<typeof setInterval> | null = null;
let monitor: ReturnType<typeof setInterval> | null = null;
let current: Promise<unknown> = Promise.resolve();
let stopping = false;

const drain = async () => {
  try {
    // Listings first (sellers are waiting), then the photo hashing queue (docs/COPIED_PHOTOS.md).
    while (!stopping && (await processModerationJobs()) + (await processImageHashQueue()) > 0) {
      /* until nothing is due */
    }
  } catch (err) {
    console.error('[moderation] worker error:', (err as Error).message);
  }
};

/** A listing was queued: check it now instead of at the next poll. Harmless when the worker doesn't run here. */
export const kickModerationWorker = () => {
  if (!timer || stopping) return;
  current = current.then(drain);
};

/**
 * server.js, and the separate worker (src/workers/moderationWorker.ts, `force`). Returns the stop function for a
 * graceful shutdown. LISTING_MODERATION_WORKER=off: no worker in the API server (run `npm run worker:moderation`).
 * Also writes the worker's heartbeat and watches the queue (alerts) every MODERATION_MONITOR_MS.
 */
export const startModerationWorker = ({ force = false }: { force?: boolean } = {}) => {
  if (!force && process.env.LISTING_MODERATION_WORKER === 'off') return async () => {};
  stopping = false;
  timer = setInterval(() => kickModerationWorker(), listingModerationConfig().pollMs);
  timer.unref?.();
  monitor = setInterval(() => void monitorQueue(), aiModerationConfig().monitorMs);
  monitor.unref?.();
  void monitorQueue();
  kickModerationWorker();
  return async () => {
    stopping = true;
    if (timer) clearInterval(timer);
    if (monitor) clearInterval(monitor);
    timer = null;
    monitor = null;
    // The check in progress finishes; unfinished ones are picked up again when their lock expires.
    await Promise.race([current, new Promise((resolve) => setTimeout(resolve, 8000).unref?.())]);
  };
};

/** Tests: back to normal. */
export const resetModerationWorker = () => {
  stopping = false;
};
