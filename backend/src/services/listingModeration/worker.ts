// The background check of listings by the AI provider (docs/LISTING_MODERATION.md). No Redis in this project: the
// queue is ListingModeration.job, worked by every server instance safely:
//   - a listing is claimed atomically (lockToken, lockedUntil), so two servers never check it at once;
//   - the result is only saved for the listing version it was made for (rev) and while the claim holds: a newer
//     edit or an admin's decision meanwhile makes it a no-op (idempotent);
//   - transient provider errors are retried with backoff (LISTING_MODERATION_MAX_RETRIES); after the last try the
//     listing is decided by the deterministic rules alone, and a risky one goes to review: never published unchecked;
//   - a listing waiting for its check is hidden (status checking), so nothing is published before it finishes.

import crypto from 'node:crypto';
import type { ModerationHit, ModerationStatus } from '@shopsphere/shared';
import { listingModerationConfig } from '../../config/listingModeration.ts';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import Product from '../../models/Product.js';
import { checkListingPhotos, processImageHashQueue } from '../imageHashing/copied-photo-detection.service.ts';
import { clearRecommendationCache } from '../recommendations.ts';
import { buildContext, imageHash, textHash } from './context.ts';
import { PHOTO_ANALYZERS, decide, runRules, sellerReasons, type ProviderScore } from './engine.ts';
import { engineConfig, listingInputOf, notifySeller, writeAudit } from './listing-moderation.service.ts';
import { ProviderError, moderationProvider, providerText } from './provider.ts';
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
  aiChecked?: { text?: boolean; images?: boolean; photos?: boolean };
  job: { attempts: number; lockToken: string | null; text?: boolean; images?: boolean; photos?: boolean };
}

const backoffMs = (attempt: number) => Math.min(10 * 60_000, 5000 * 2 ** attempt);
const SEVERITY = ['low', 'medium', 'high', 'critical'];
const severityOf = (hits: readonly ModerationHit[]) => hits.reduce<string | null>((top, h) => (!top || SEVERITY.indexOf(h.severity) > SEVERITY.indexOf(top) ? h.severity : top), null);

/** Takes the next due listing, or null. */
const claim = async () => {
  const now = new Date();
  const token = crypto.randomBytes(12).toString('hex');
  const doc = (await ListingModeration.findOneAndUpdate(
    { 'job.due': true, 'job.retryAt': { $lte: now }, $or: [{ 'job.lockedUntil': null }, { 'job.lockedUntil': { $lt: now } }] },
    { $set: { 'job.lockedUntil': new Date(now.getTime() + listingModerationConfig().lockMs), 'job.lockToken': token } },
    { sort: { 'job.retryAt': 1 }, returnDocument: 'after' },
  ).lean()) as unknown as JobDoc | null;
  return doc ? { doc, token } : null;
};

/**
 * Saves the outcome for the version that was checked. false: the listing changed or was decided meanwhile, so
 * nothing was written.
 */
const finish = async (doc: JobDoc, token: string, outcome: { status: ModerationStatus; hits: ModerationHit[]; providerState: 'ok' | 'failed' | 'not_used'; providerError: string | null; reasons: ReturnType<typeof sellerReasons>; score: number }) => {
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
  if (outcome.status === 'approved') clearRecommendationCache();
  const product = (await Product.findById(doc.product).select('title').lean()) as unknown as { title: string } | null;
  await writeAudit({
    product: doc.product as string,
    seller: doc.seller as string,
    actorRole: 'system',
    action: 'auto_decision',
    previousStatus: doc.status,
    newStatus: outcome.status,
    reason: held.map((h) => `${h.ruleId}: ${h.reason}`).join(' · ').slice(0, 1900) || (outcome.providerError ? `Provider unavailable: ${outcome.providerError}` : ''),
    sellerReason: outcome.reasons.map((r) => r.message).join(' ').slice(0, 1900),
    ruleIds: held.map((h) => h.ruleId),
    categories: [...new Set(held.map((h) => h.category))],
    processingMs: now.getTime() - new Date(doc.submittedAt).getTime(),
  });
  // Waiting for a check isn't "held back" for the seller: only real holds and their approvals are news.
  await notifySeller({ productId: doc.product as string, sellerId: (doc.seller as string) ?? null, title: product?.title ?? 'Your product' }, outcome.status, doc.status === 'checking' ? null : doc.status, doc.rev);
  return true;
};

/** One listing: the provider's view, merged with the rules, decided again. */
export const checkListing = async (doc: JobDoc, token: string) => {
  const product = await Product.findOne({ _id: doc.product, 'moderation.rev': doc.rev });
  if (!product) {
    // Edited (a newer job exists) or deleted: this job is done.
    await ListingModeration.updateOne({ _id: doc._id, rev: doc.rev, 'job.lockToken': token }, { $set: { 'job.due': false, 'job.lockedUntil': null, 'job.lockToken': null } });
    return 'stale' as const;
  }
  const config = listingModerationConfig();
  const provider = moderationProvider();
  const input = listingInputOf(product as unknown as Parameters<typeof listingInputOf>[0]);
  const rules = await loadRules();
  const ctx = await buildContext(input, { productId: product._id, sellerId: (product.seller as unknown as string) ?? null, categoryId: product.categoryId });

  // Only what changed is sent: the job says which parts (jobs queued before this field existed ask for both).
  const askText = (doc.job.text ?? true) && rules.some((r) => r.analyzer === 'ai_text');
  const askImages = (doc.job.images ?? true) && config.imageCheckEnabled && rules.some((r) => r.analyzer === 'ai_image') && input.images.length > 0;
  // Copied-photo detection (docs/COPIED_PHOTOS.md): hashes the photos (downloading seller links) and compares them.
  const askPhotos = Boolean(doc.job.photos) && imageHashingConfig().enabled;
  // The earlier answers for the part not asked again still hold.
  const kept = (doc.hits ?? []).filter(
    (h) => (h.source === 'ai_text' && !askText) || (h.source === 'ai_image' && !askImages) || (h.source === 'image_hash' && !askPhotos),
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

  if (failure) {
    const attempts = doc.job.attempts + 1;
    if (failure.transient && attempts <= config.maxRetries) {
      await ListingModeration.updateOne(
        { _id: doc._id, rev: doc.rev, 'job.lockToken': token },
        { $set: { 'job.attempts': attempts, 'job.retryAt': new Date(Date.now() + backoffMs(attempts)), 'job.lockedUntil': null, 'job.lockToken': null, 'job.lastError': failure.message } },
      );
      return 'retry' as const;
    }
    // Out of tries: the rules alone. Only a listing the rules found nothing serious in is published; anything of
    // medium risk or more waits for a person.
    const ruleHits = [...(doc.hits ?? []).filter((h) => h.source === 'rules'), ...kept, ...photoHits];
    const decided = decide(ruleHits, engineConfig());
    const risky = ruleHits.some((h) => SEVERITY.indexOf(h.severity) >= 1);
    const status: ModerationStatus = decided.status !== 'approved' ? decided.status : risky ? 'pending_review' : 'approved';
    await writeAudit({ product: doc.product as string, seller: doc.seller as string, actorRole: 'system', action: 'provider_failed', previousStatus: doc.status, newStatus: status, reason: `${failure.message} after ${attempts} tr${attempts === 1 ? 'y' : 'ies'}` });
    await finish(doc, token, { status, hits: ruleHits, providerState: 'failed', providerError: failure.message, reasons: sellerReasons(ruleHits, rules), score: decided.score });
    return 'failed' as const;
  }

  // The hashes are of the version being checked: the next edit can reuse these answers.
  await ListingModeration.updateOne(
    { _id: doc._id, rev: doc.rev },
    { $set: { textHash: textHash(input), imageHash: imageHash(input), 'aiChecked.text': Boolean(doc.aiChecked?.text || (provider && askText)), 'aiChecked.images': Boolean(doc.aiChecked?.images || (provider && askImages)), 'aiChecked.photos': Boolean(doc.aiChecked?.photos || askPhotos) } },
  );
  const ai = runRules(input, rules, { ...ctx, aiText: askText ? (aiText ?? null) : undefined, aiImages: askImages ? (aiImages ?? null) : undefined }, (r) => r.analyzer === 'ai_text' || r.analyzer === 'ai_image');
  const hits = [...(doc.hits ?? []).filter((h) => h.source === 'rules'), ...kept, ...ai, ...photoHits];
  const decision = decide(hits, engineConfig());
  await finish(doc, token, { status: decision.status, hits, providerState: provider && (askText || askImages) ? 'ok' : 'not_used', providerError: null, reasons: sellerReasons(hits, rules), score: decision.score });
  return 'done' as const;
};

/** Works off due listings, up to `batch`. Returns how many were handled. */
export const processModerationJobs = async (batch = listingModerationConfig().batch) => {
  let handled = 0;
  for (let i = 0; i < batch && !stopping; i++) {
    const next = await claim();
    if (!next) break;
    try {
      await checkListing(next.doc, next.token);
    } catch (err) {
      console.error('[moderation] check failed:', (err as Error).message);
      // Released for a later try; the listing stays hidden meanwhile.
      await ListingModeration.updateOne(
        { _id: next.doc._id, 'job.lockToken': next.token },
        { $set: { 'job.lockedUntil': null, 'job.lockToken': null, 'job.retryAt': new Date(Date.now() + backoffMs(next.doc.job.attempts + 1)) }, $inc: { 'job.attempts': 1 } },
      ).catch(() => {});
    }
    handled++;
  }
  return handled;
};

// ---------- The loop ----------

let timer: ReturnType<typeof setInterval> | null = null;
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

/** server.js. Returns the stop function for a graceful shutdown. LISTING_MODERATION_WORKER=off: no worker here. */
export const startModerationWorker = () => {
  if (process.env.LISTING_MODERATION_WORKER === 'off') return async () => {};
  stopping = false;
  timer = setInterval(() => kickModerationWorker(), listingModerationConfig().pollMs);
  timer.unref?.();
  kickModerationWorker();
  return async () => {
    stopping = true;
    if (timer) clearInterval(timer);
    timer = null;
    // The check in progress finishes; unfinished ones are picked up again when their lock expires.
    await Promise.race([current, new Promise((resolve) => setTimeout(resolve, 8000).unref?.())]);
  };
};

/** Tests: back to normal. */
export const resetModerationWorker = () => {
  stopping = false;
};
