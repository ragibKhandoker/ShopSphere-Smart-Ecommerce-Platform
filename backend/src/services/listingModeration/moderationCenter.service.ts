// The AI Product Moderation Center (docs/AI_MODERATION_QUEUE.md): the jobs table, a job's result, the queue
// statistics, and what admins and sellers can do with the queue: retry a failed job, cancel a queued one, re-analyze
// a listing, review it (approve, reject, request changes or evidence, false positive, suspend, note), and a seller's
// resubmission. Every action is conditional on the state the caller saw, and audit-logged.

import mongoose from 'mongoose';
import type {
  AiCheckState,
  AiReview,
  ModerationCategory,
  ModerationFinalDecision,
  ModerationHit,
  ModerationJobDetail,
  ModerationJobItem,
  ModerationJobPriority,
  ModerationJobSort,
  ModerationJobStatus,
  ModerationJobType,
  ModerationQueueStats,
  ModerationResultView,
  ModerationReviewAction,
  ModerationRiskLevel,
  ModerationStatus,
} from '@shopsphere/shared';
import { aiModerationConfig } from '../../config/aiModeration.ts';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import ModerationAuditLog from '../../models/ModerationAuditLog.ts';
import ModerationJob, { JOB_STATUSES } from '../../models/ModerationJob.ts';
import ModerationResult from '../../models/ModerationResult.ts';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import WorkerHeartbeat from '../../models/WorkerHeartbeat.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { aiReviewProvider } from './aiModeration.service.ts';
import { STATUS_MESSAGES } from './engine.ts';
import { notifySeller, writeAudit } from './listing-moderation.service.ts';
import { markCancelled, priorityNumber, recordQueuedJob, saveJobId } from './moderationOrchestrator.service.ts';
import { decideListing, type DecisionOutcome } from './reviews.ts';

type Id = mongoose.Types.ObjectId;
const oid = (id: unknown) => new mongoose.Types.ObjectId(String(id));
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- Rows ----------

interface JobDoc {
  _id: Id;
  jobId: string;
  product: Id;
  seller: Id | null;
  rev: string;
  moderationType: ModerationJobType;
  priority: ModerationJobPriority;
  status: ModerationJobStatus;
  active: boolean;
  attemptsMade: number;
  maximumAttempts: number;
  queuedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  nextRetryAt: Date | null;
  lastError: string | null;
  cancelledReason: string | null;
  result: Id | null;
  riskScore: number | null;
  riskLevel: ModerationRiskLevel | null;
  finalDecision: ModerationFinalDecision | null;
  categories: ModerationCategory[];
  aiState: AiCheckState | null;
  durationMs: number | null;
}

const JOB_FIELDS =
  'jobId product seller rev moderationType priority status active attemptsMade maximumAttempts queuedAt startedAt completedAt nextRetryAt lastError cancelledReason result riskScore riskLevel finalDecision categories aiState durationMs';

/** The products, sellers and listing statuses of these jobs, in three queries. */
const enrich = async (jobs: JobDoc[]): Promise<BeforeJson<ModerationJobItem>[]> => {
  const productIds = [...new Set(jobs.map((j) => String(j.product)))].map(oid);
  const sellerIds = [...new Set(jobs.map((j) => (j.seller ? String(j.seller) : '')).filter(Boolean))].map(oid);
  const [products, sellers, records] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).select('title image category').lean() as unknown as Promise<{ _id: Id; title: string; image?: string; category?: string }[]>,
    User.find({ _id: { $in: sellerIds } }).select('name seller.shopName').lean() as unknown as Promise<{ _id: Id; name: string; seller?: { shopName?: string } }[]>,
    ListingModeration.find({ product: { $in: productIds } }).select('product status').lean() as unknown as Promise<{ product: Id; status: ModerationStatus }[]>,
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const sellerOf = new Map(sellers.map((u) => [String(u._id), u]));
  const statusOf = new Map(records.map((r) => [String(r.product), r.status]));
  return jobs.map((j) => {
    const p = productOf.get(String(j.product));
    const u = j.seller ? sellerOf.get(String(j.seller)) : undefined;
    return {
      jobId: j.jobId,
      productId: String(j.product),
      product: p ? { title: p.title, image: p.image ?? '', category: p.category ?? '' } : null,
      seller: u ? { id: String(u._id), name: u.name, shopName: u.seller?.shopName ?? '' } : null,
      moderationType: j.moderationType,
      priority: j.priority,
      status: j.status,
      attemptsMade: j.attemptsMade,
      maximumAttempts: j.maximumAttempts,
      queuedAt: new Date(j.queuedAt).toISOString(),
      startedAt: iso(j.startedAt),
      completedAt: iso(j.completedAt),
      nextRetryAt: iso(j.nextRetryAt),
      lastError: j.lastError,
      cancelledReason: j.cancelledReason,
      moderationStatus: statusOf.get(String(j.product)) ?? null,
      riskScore: j.riskScore,
      riskLevel: j.riskLevel,
      finalDecision: j.finalDecision,
      categories: j.categories ?? [],
      aiState: j.aiState,
      durationMs: j.durationMs,
    };
  });
};

// ---------- The jobs table ----------

export interface JobsQuery {
  status?: ModerationJobStatus;
  riskLevel?: ModerationRiskLevel;
  moderationStatus?: ModerationStatus;
  category?: ModerationCategory;
  product?: string;
  productCategory?: string;
  seller?: string;
  search?: string;
  from?: Date;
  to?: Date;
  sort: ModerationJobSort;
  page: number;
  limit: number;
}

/** At most this many products / sellers match a text filter (the table is paged anyway). */
const MATCH_LIMIT = 2000;

const SORTS: Record<ModerationJobSort, Record<string, 1 | -1>> = {
  risk: { riskScore: -1, queuedAt: -1 },
  critical: { criticalRank: 1, riskScore: -1, queuedAt: -1 },
  // Still waiting first, the longest waiting first.
  oldest: { activeRank: 1, queuedAt: 1 },
  newest: { queuedAt: -1 },
  failed: { failedRank: 1, completedAt: -1, queuedAt: -1 },
};

export const listJobs = async (q: JobsQuery) => {
  const match: Record<string, unknown> = {};
  if (q.status) match.status = q.status;
  if (q.riskLevel) match.riskLevel = q.riskLevel;
  if (q.category) match.categories = q.category;
  if (q.from || q.to) match.queuedAt = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  const productFilters: Record<string, unknown>[] = [];
  if (q.search) productFilters.push({ title: new RegExp(escapeRegex(q.search.slice(0, 80)), 'i') });
  if (q.productCategory) productFilters.push({ category: q.productCategory });
  if (productFilters.length) {
    const ids = (await Product.find({ $and: productFilters }).select('_id').limit(MATCH_LIMIT).lean()).map((p) => p._id);
    match.product = { $in: ids };
  }
  if (q.product) {
    const only = q.product;
    match.product = { $in: match.product ? (match.product as { $in: unknown[] }).$in.filter((p) => String(p) === only) : [new mongoose.Types.ObjectId(only)] };
  }
  if (q.moderationStatus) {
    const ids = (await ListingModeration.find({ status: q.moderationStatus }).select('product').sort({ submittedAt: -1 }).limit(MATCH_LIMIT).lean()).map((r) => r.product);
    match.product = match.product ? { $in: ids.filter((id) => (match.product as { $in: unknown[] }).$in.some((p) => String(p) === String(id))) } : { $in: ids };
  }
  if (q.seller) {
    const re = new RegExp(escapeRegex(q.seller.slice(0, 80)), 'i');
    const ids = (await User.find({ role: 'seller', $or: [{ name: re }, { 'seller.shopName': re }] }).select('_id').limit(MATCH_LIMIT).lean()).map((u) => u._id);
    match.seller = { $in: ids };
  }
  const [rows, total] = await Promise.all([
    ModerationJob.aggregate<JobDoc>([
      { $match: match },
      {
        $addFields: {
          criticalRank: { $cond: [{ $eq: ['$riskLevel', 'CRITICAL'] }, 0, { $cond: [{ $eq: ['$riskLevel', 'HIGH'] }, 1, 2] }] },
          activeRank: { $cond: ['$active', 0, 1] },
          failedRank: { $cond: [{ $eq: ['$status', 'FAILED'] }, 0, { $cond: [{ $eq: ['$status', 'RETRYING'] }, 1, 2] }] },
        },
      },
      { $sort: SORTS[q.sort] },
      { $skip: (q.page - 1) * q.limit },
      { $limit: q.limit },
    ]),
    ModerationJob.countDocuments(match),
  ]);
  return { jobs: await enrich(rows), page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)) };
};

// ---------- One job ----------

interface ResultDoc {
  _id: Id;
  jobId: string | null;
  overallRiskScore: number;
  riskLevel: ModerationRiskLevel;
  finalDecision: ModerationFinalDecision;
  status: ModerationStatus;
  breakdown: ModerationResultView['breakdown'];
  aiState: AiCheckState;
  aiReview: AiReview | null;
  aiError: string | null;
  hits: ModerationHit[];
  aiUsage: ModerationResultView['aiUsage'];
  reviewAction: ModerationReviewAction | null;
  reviewedBy: Id | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

const resultView = async (r: ResultDoc): Promise<BeforeJson<ModerationResultView>> => {
  const reviewer = r.reviewedBy ? ((await User.findById(r.reviewedBy).select('name').lean()) as unknown as { name: string } | null) : null;
  return {
    id: String(r._id),
    jobId: r.jobId,
    overallRiskScore: r.overallRiskScore,
    riskLevel: r.riskLevel,
    finalDecision: r.finalDecision,
    status: r.status,
    breakdown: { rules: r.breakdown?.rules ?? 0, ai: r.breakdown?.ai ?? 0, photos: r.breakdown?.photos ?? 0, price: r.breakdown?.price ?? 0 },
    aiState: r.aiState,
    aiReview: r.aiReview ?? null,
    aiError: r.aiError,
    hits: r.hits ?? [],
    aiUsage: {
      model: r.aiUsage?.model ?? null,
      inputTokens: r.aiUsage?.inputTokens ?? 0,
      outputTokens: r.aiUsage?.outputTokens ?? 0,
      costUsd: r.aiUsage?.costUsd ?? 0,
      cached: Boolean(r.aiUsage?.cached),
      durationMs: r.aiUsage?.durationMs ?? null,
    },
    reviewAction: r.reviewAction ?? null,
    reviewedBy: reviewer?.name ?? null,
    reviewedAt: iso(r.reviewedAt),
    createdAt: new Date(r.createdAt).toISOString(),
  };
};

export const jobDetail = async (jobId: string): Promise<BeforeJson<ModerationJobDetail> | null> => {
  const job = (await ModerationJob.findOne({ jobId }).select(JOB_FIELDS).lean()) as unknown as JobDoc | null;
  if (!job) return null;
  const [result, others, record] = await Promise.all([
    job.result ? (ModerationResult.findById(job.result).lean() as unknown as Promise<ResultDoc | null>) : null,
    ModerationJob.find({ product: job.product, jobId: { $ne: jobId } }).sort({ queuedAt: -1 }).limit(20).select(JOB_FIELDS).lean() as unknown as Promise<JobDoc[]>,
    ListingModeration.findOne({ product: job.product }).select('rev').lean() as unknown as Promise<{ rev: string } | null>,
  ]);
  const [item, ...otherJobs] = await enrich([job, ...others]);
  return { job: item, result: result ? await resultView(result) : null, otherJobs, current: record?.rev === job.rev };
};

// ---------- Queueing a check again ----------

export type QueueOutcome = { ok: true; job: BeforeJson<ModerationJobItem> } | { ok: false; why: 'not_found' | 'queued' | 'no_seller' | 'changed' };

interface RecordDoc {
  _id: Id;
  product: Id;
  seller: Id | null;
  status: ModerationStatus;
  rev: string;
  job?: { due?: boolean };
}

/**
 * Queues a full check of the listing's current version: every part, the AI review afresh for a re-analysis. The
 * listing keeps its status meanwhile (`checking` for a seller's resubmission). One active check per listing.
 */
const requeue = async (
  productId: string,
  o: { type: Extract<ModerationJobType, 'reanalyze' | 'retry' | 'resubmit'>; priority?: ModerationJobPriority; requestedBy: string; expectRev?: string; status?: ModerationStatus },
): Promise<QueueOutcome> => {
  const product = (await Product.findById(productId).select('seller').lean()) as unknown as { _id: Id; seller?: Id | null } | null;
  if (!product) return { ok: false, why: 'not_found' };
  if (!product.seller) return { ok: false, why: 'no_seller' };
  const record = (await ListingModeration.findOne({ product: product._id }).select('product seller status rev job.due').lean()) as unknown as RecordDoc | null;
  if (!record) return { ok: false, why: 'not_found' };
  if (o.expectRev && record.rev !== o.expectRev) return { ok: false, why: 'changed' };
  if (record.job?.due || (await ModerationJob.exists({ product: product._id, active: true }))) return { ok: false, why: 'queued' };
  const n = await ModerationJob.countDocuments({ product: product._id, rev: record.rev });
  const jobId = n ? `${saveJobId(product._id, record.rev)}:${n + 1}` : saveJobId(product._id, record.rev);
  const now = new Date();
  const queued = await ListingModeration.updateOne(
    { _id: record._id, rev: record.rev, status: record.status, 'job.due': { $ne: true } },
    {
      $set: {
        ...(o.status && { status: o.status }),
        'job.due': true,
        'job.text': true,
        'job.images': true,
        'job.photos': imageHashingConfig().enabled,
        'job.review': Boolean(aiReviewProvider()),
        'job.fresh': o.type === 'reanalyze',
        'job.jobId': jobId,
        'job.priority': priorityNumber(o.type, o.priority),
        'job.attempts': 0,
        'job.retryAt': now,
        'job.lockedUntil': null,
        'job.lockToken': null,
        'job.lastError': null,
      },
    },
  );
  if (!queued.modifiedCount) return { ok: false, why: 'changed' };
  if (o.status) await Product.updateOne({ _id: product._id, 'moderation.rev': record.rev }, { $set: { 'moderation.status': o.status } });
  await recordQueuedJob({
    productId: product._id,
    sellerId: product.seller,
    rev: record.rev,
    type: o.type,
    priority: o.priority,
    requestedBy: oid(o.requestedBy),
    jobId,
    parts: { text: true, images: true, photos: imageHashingConfig().enabled, review: Boolean(aiReviewProvider()) },
  });
  const { kickModerationWorker } = await import('./worker.ts');
  kickModerationWorker();
  const job = (await ModerationJob.findOne({ jobId }).select(JOB_FIELDS).lean()) as unknown as JobDoc | null;
  if (!job) return { ok: false, why: 'changed' };
  return { ok: true, job: (await enrich([job]))[0] };
};

export const reanalyzeListing = async (productId: string, reason: string, adminId: string, priority?: ModerationJobPriority): Promise<QueueOutcome> => {
  const out = await requeue(productId, { type: 'reanalyze', priority, requestedBy: adminId });
  if (out.ok) {
    await writeAudit({ product: productId, actor: adminId, actorRole: 'admin', action: 'reanalyzed', reason: `${reason} (job ${out.job.jobId}, ${out.job.priority} priority)` });
  }
  return out;
};

export type JobActionOutcome = QueueOutcome | { ok: false; why: 'job_not_found' | 'bad_state' };

/** A failed or cancelled job of the listing's current version, queued again. */
export const retryJob = async (jobId: string, reason: string, adminId: string, priority?: ModerationJobPriority): Promise<JobActionOutcome> => {
  const job = (await ModerationJob.findOne({ jobId }).select('product rev status').lean()) as unknown as { product: Id; rev: string; status: ModerationJobStatus } | null;
  if (!job) return { ok: false, why: 'job_not_found' };
  if (job.status !== 'FAILED' && job.status !== 'CANCELLED') return { ok: false, why: 'bad_state' };
  const out = await requeue(String(job.product), { type: 'retry', priority, requestedBy: adminId, expectRev: job.rev });
  if (out.ok) {
    await writeAudit({ product: job.product, actor: adminId, actorRole: 'admin', action: 'job_retried', reason: `${reason} (retry of ${jobId} as ${out.job.jobId})` });
  }
  return out;
};

/**
 * A queued (or retrying) job is taken off the queue; one in progress can't be. A listing still waiting for its first
 * result goes to an admin instead (never published unchecked).
 */
export const cancelJob = async (jobId: string, reason: string, adminId: string): Promise<JobActionOutcome> => {
  const job = (await ModerationJob.findOne({ jobId }).select(JOB_FIELDS).lean()) as unknown as JobDoc | null;
  if (!job) return { ok: false, why: 'job_not_found' };
  if (job.status !== 'QUEUED' && job.status !== 'RETRYING') return { ok: false, why: 'bad_state' };
  const record = (await ListingModeration.findOne({ product: job.product }).select('status rev').lean()) as unknown as { status: ModerationStatus; rev: string } | null;
  if (record) {
    const held: ModerationStatus | null = record.status === 'checking' ? 'pending_review' : null;
    const updated = await ListingModeration.updateOne(
      { product: job.product, 'job.jobId': jobId, 'job.lockToken': null },
      { $set: { 'job.due': false, 'job.lastError': null, ...(held && { status: held, requiresManualReview: true }) } },
    );
    if (!updated.matchedCount && (await ListingModeration.exists({ product: job.product, 'job.jobId': jobId, 'job.due': true }))) return { ok: false, why: 'bad_state' };
    if (held && updated.modifiedCount) {
      await Product.updateOne({ _id: job.product, 'moderation.rev': record.rev }, { $set: { 'moderation.status': held } });
    }
    await writeAudit({ product: job.product, seller: job.seller, actor: adminId, actorRole: 'admin', action: 'job_cancelled', previousStatus: record.status, newStatus: held ?? record.status, reason: `${reason} (job ${jobId})` });
  }
  await markCancelled(jobId, `Cancelled by an admin: ${reason}`);
  const fresh = (await ModerationJob.findOne({ jobId }).select(JOB_FIELDS).lean()) as unknown as JobDoc;
  return { ok: true, job: (await enrich([fresh]))[0] };
};

// ---------- Reviewing a listing ----------

export const REVIEW_MESSAGES: Record<ModerationReviewAction, string> = {
  approve: 'Listing approved: it is on sale now.',
  reject: 'Listing rejected. The seller was told why.',
  request_changes: 'Changes requested. The seller was asked to edit the listing.',
  request_evidence: 'Evidence requested. The seller was asked to provide it and resubmit.',
  false_positive: 'Marked as a false positive and approved.',
  suspend: 'Listing suspended: it is hidden from the shop.',
  note: 'Note saved.',
};

export type ReviewOutcome = DecisionOutcome;

/** An admin's review from the moderation center: a decision (reviews.ts decideListing) or an internal note. */
export const reviewListing = async (productId: string, action: ModerationReviewAction, reason: string, adminId: string): Promise<ReviewOutcome> => {
  let out: DecisionOutcome;
  if (action === 'note') {
    const product = (await Product.findById(productId).select('seller moderation.status').lean()) as unknown as { _id: Id; seller?: Id | null; moderation?: { status?: ModerationStatus } } | null;
    if (!product) return { ok: false, why: 'not_found' };
    const status = product.moderation?.status ?? 'approved';
    await writeAudit({ product: product._id, seller: product.seller ?? null, actor: adminId, actorRole: 'admin', action: 'note', previousStatus: status, newStatus: status, reason });
    out = { ok: true, status, previous: status };
  } else if (action === 'request_evidence') {
    out = await decideListing(productId, 'request_changes', `Please provide evidence: ${reason}`, adminId, { auditAction: 'evidence_requested' });
  } else if (action === 'false_positive') {
    out = await decideListing(productId, 'approve', reason, adminId, { auditAction: 'false_positive', falsePositive: true });
  } else {
    out = await decideListing(productId, action, reason, adminId);
  }
  if (out.ok) {
    // The latest result records who reviewed it and how.
    const latest = (await ModerationResult.findOne({ product: oid(productId) }).sort({ createdAt: -1 }).select('_id').lean()) as { _id: Id } | null;
    if (latest) await ModerationResult.updateOne({ _id: latest._id }, { $set: { reviewAction: action, reviewedBy: oid(adminId), reviewedAt: new Date() } });
  }
  return out;
};

// ---------- Statistics ----------

const DAY = 86_400_000;

export const queueStats = async (): Promise<BeforeJson<ModerationQueueStats>> => {
  const cfg = aiModerationConfig();
  const now = Date.now();
  const days = 30;
  const [byStatus, listingStatus, risk, oldest, processing, lastHour, failedDay, workers, ai] = await Promise.all([
    ModerationJob.aggregate<{ _id: ModerationJobStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ListingModeration.aggregate<{ _id: ModerationStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ListingModeration.aggregate<{ _id: ModerationRiskLevel; n: number }>([
      { $match: { riskLevel: { $in: ['HIGH', 'CRITICAL'] }, status: { $in: ['checking', 'flagged', 'pending_review'] } } },
      { $group: { _id: '$riskLevel', n: { $sum: 1 } } },
    ]),
    ModerationJob.findOne({ status: { $in: ['QUEUED', 'RETRYING'] } }).sort({ queuedAt: 1 }).select('queuedAt').lean() as Promise<{ queuedAt: Date } | null>,
    ModerationJob.aggregate<{ avg: number }>([
      { $match: { status: 'COMPLETED', completedAt: { $gte: new Date(now - 7 * DAY) }, durationMs: { $ne: null } } },
      { $group: { _id: null, avg: { $avg: '$durationMs' } } },
    ]),
    ModerationJob.countDocuments({ status: 'COMPLETED', completedAt: { $gte: new Date(now - 3_600_000) } }),
    ModerationJob.countDocuments({ status: 'FAILED', completedAt: { $gte: new Date(now - DAY) } }),
    WorkerHeartbeat.find({ kind: 'moderation' }).sort({ beatAt: -1 }).limit(20).lean() as unknown as Promise<{ name: string; host: string; pid: number; startedAt: Date; beatAt: Date; processed: number; failed: number }[]>,
    ModerationJob.aggregate<{ calls: number; cached: number; failures: number; input: number; output: number; cost: number }>([
      { $match: { queuedAt: { $gte: new Date(now - days * DAY) } } },
      {
        $group: {
          _id: null,
          calls: { $sum: '$aiUsage.calls' },
          cached: { $sum: { $cond: ['$aiUsage.cached', 1, 0] } },
          failures: { $sum: '$aiUsage.failures' },
          input: { $sum: '$aiUsage.inputTokens' },
          output: { $sum: '$aiUsage.outputTokens' },
          cost: { $sum: '$aiUsage.costUsd' },
        },
      },
    ]),
  ]);
  const jobs = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<ModerationJobStatus, number>;
  for (const g of byStatus) jobs[g._id] = g.n;
  const listings = Object.fromEntries(listingStatus.map((g) => [g._id, g.n])) as Partial<Record<ModerationStatus, number>>;
  const riskOf = Object.fromEntries(risk.map((g) => [g._id, g.n])) as Partial<Record<ModerationRiskLevel, number>>;
  const a = ai[0];
  return {
    jobs: { ...jobs, total: Object.values(jobs).reduce((x, y) => x + y, 0) },
    listings: {
      pendingReview: (listings.pending_review ?? 0) + (listings.flagged ?? 0),
      highRisk: riskOf.HIGH ?? 0,
      critical: riskOf.CRITICAL ?? 0,
      autoApproved: await ListingModeration.countDocuments({ status: 'approved', decidedBy: 'system' }),
      rejected: listings.rejected ?? 0,
      suspended: listings.suspended ?? 0,
    },
    oldestQueuedAt: iso(oldest?.queuedAt),
    avgProcessingMs: processing[0] ? Math.round(processing[0].avg) : null,
    processedLastHour: lastHour,
    failedLastDay: failedDay,
    workers: workers.map((w) => ({
      name: w.name,
      host: w.host,
      pid: w.pid,
      startedAt: new Date(w.startedAt).toISOString(),
      beatAt: new Date(w.beatAt).toISOString(),
      alive: now - new Date(w.beatAt).getTime() < 2 * 60_000 + cfg.monitorMs,
      processed: w.processed,
      failed: w.failed,
    })),
    ai: {
      enabled: cfg.enabled,
      provider: cfg.provider,
      model: cfg.enabled ? cfg.model : null,
      days,
      calls: a?.calls ?? 0,
      cachedCalls: a?.cached ?? 0,
      failures: a?.failures ?? 0,
      inputTokens: a?.input ?? 0,
      outputTokens: a?.output ?? 0,
      costUsd: Math.round((a?.cost ?? 0) * 10_000) / 10_000,
    },
    thresholds: cfg.thresholds,
  };
};

// ---------- Sellers ----------

const ALL_STATUSES: ModerationStatus[] = ['checking', 'approved', 'flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'];

export const sellerOverview = async (sellerId: string) => {
  const seller = oid(sellerId);
  const [grouped, checking] = await Promise.all([
    Product.aggregate<{ _id: ModerationStatus; n: number }>([{ $match: { seller, 'moderation.status': { $exists: true } } }, { $group: { _id: '$moderation.status', n: { $sum: 1 } } }]),
    ModerationJob.countDocuments({ seller, active: true }),
  ]);
  const counts = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<ModerationStatus, number>;
  for (const g of grouped) counts[g._id] = g.n;
  return { counts: { all: Object.values(counts).reduce((x, y) => x + y, 0), ...counts }, checking };
};

/** Statuses a seller may send for another check without editing. */
const RESUBMITTABLE: ModerationStatus[] = ['flagged', 'rejected', 'changes_requested'];

export type ResubmitOutcome = { ok: true; status: ModerationStatus; message: string } | { ok: false; why: 'not_found' | 'not_allowed' | 'too_soon' | 'queued' };

/**
 * A seller asks for another look without editing. A listing an admin decided goes back to an admin (with the
 * seller's note); one the automatic check held is checked again in full. Once per MODERATION_RESUBMIT_COOLDOWN_MINUTES.
 */
export const resubmitListing = async (sellerId: string, productId: string, note: string): Promise<ResubmitOutcome> => {
  const product = (await Product.findOne({ _id: productId, seller: oid(sellerId) }).select('title seller moderation').lean()) as unknown as {
    _id: Id;
    title: string;
    seller: Id;
    moderation?: { status?: ModerationStatus; rev?: string };
  } | null;
  if (!product) return { ok: false, why: 'not_found' };
  const record = (await ListingModeration.findOne({ product: product._id }).select('status decidedBy rev job.due').lean()) as unknown as {
    status: ModerationStatus;
    decidedBy: 'system' | 'admin';
    rev: string;
    job?: { due?: boolean };
  } | null;
  if (!record || !RESUBMITTABLE.includes(record.status)) return { ok: false, why: 'not_allowed' };
  if (record.job?.due) return { ok: false, why: 'queued' };
  const cooldown = aiModerationConfig().resubmitCooldownMinutes;
  if (cooldown && (await ModerationAuditLog.exists({ product: product._id, action: 'resubmit', at: { $gte: new Date(Date.now() - cooldown * 60_000) } }))) {
    return { ok: false, why: 'too_soon' };
  }
  const sellerNote = note ? `Seller’s note: ${note}` : 'Sent for another check without changes.';

  if (record.decidedBy === 'admin') {
    // An admin's decision is looked at again by an admin, never overturned by the same automatic check.
    const moved = await ListingModeration.updateOne(
      { product: product._id, rev: record.rev, status: record.status },
      { $set: { status: 'pending_review', requiresManualReview: true } },
    );
    if (!moved.modifiedCount) return { ok: false, why: 'not_allowed' };
    await Product.updateOne({ _id: product._id }, { $set: { 'moderation.status': 'pending_review' } });
    await writeAudit({ product: product._id, seller: product.seller, actor: sellerId, actorRole: 'seller', action: 'resubmit', previousStatus: record.status, newStatus: 'pending_review', reason: sellerNote, sellerReason: 'You sent the listing for another review.' });
    await notifySeller({ productId: product._id, sellerId: product.seller, title: product.title }, 'pending_review', null, `resubmit-${Date.now()}`);
    return { ok: true, status: 'pending_review', message: STATUS_MESSAGES.pending_review };
  }

  const out = await requeue(String(product._id), { type: 'resubmit', requestedBy: sellerId, status: 'checking' });
  if (!out.ok) return { ok: false, why: out.why === 'queued' ? 'queued' : out.why === 'not_found' ? 'not_found' : 'not_allowed' };
  await writeAudit({ product: product._id, seller: product.seller, actor: sellerId, actorRole: 'seller', action: 'resubmit', previousStatus: record.status, newStatus: 'checking', reason: sellerNote, sellerReason: 'You sent the listing for another check.' });
  return { ok: true, status: 'checking', message: STATUS_MESSAGES.checking };
};

