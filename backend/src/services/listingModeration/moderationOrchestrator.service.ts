// The moderation job queue around the listing checks (docs/AI_MODERATION_QUEUE.md):
//
//   - the unified risk score (0-100) of a check, from four signals: the rules, the AI (provider + AI review), copied
//     photos and the price. Each hit counts in exactly one signal, and the signals are combined so that none is
//     counted twice: overall = 100 × (1 − Π(1 − weight × signal / 100)). LOW / MEDIUM / HIGH / CRITICAL by the
//     thresholds in config/aiModeration.ts;
//   - the final decision: the engine's decision, but a HIGH or CRITICAL listing, or one whose required AI review
//     failed, is never approved automatically;
//   - ModerationJob records: queued with each check (deterministic jobId), PROCESSING while a worker has it,
//     RETRYING after a temporary failure, COMPLETED with its ModerationResult, FAILED after repeated crashes
//     (dead letter: the listing waits for an admin, never published unchecked), CANCELLED when superseded;
//   - the queue monitor: worker heartbeats and the admin alerts (backlog, stuck queue, AI failures), each once.
//
// The queue itself stays ListingModeration.job, claimed atomically by worker.ts: no Redis is needed.

import crypto from 'node:crypto';
import os from 'node:os';
import mongoose from 'mongoose';
import type {
  AiCheckState,
  AiReview,
  ModerationFinalDecision,
  ModerationHit,
  ModerationJobPriority,
  ModerationJobType,
  ModerationRiskBreakdown,
  ModerationRiskLevel,
  ModerationStatus,
} from '@shopsphere/shared';
import { aiModerationConfig, type AiModerationConfig } from '../../config/aiModeration.ts';
import ListingModeration from '../../models/ListingModeration.ts';
import ModerationJob, { ACTIVE_JOB_STATUSES } from '../../models/ModerationJob.ts';
import ModerationResult from '../../models/ModerationResult.ts';
import Product from '../../models/Product.js';
import WorkerHeartbeat from '../../models/WorkerHeartbeat.ts';
import { aiFailuresNotice, backlogNotice, criticalListingNotice, jobFailedNotice, stuckQueueNotice } from '../../views/notifications/moderationQueue.ts';
import { notifyMany } from '../notifications.ts';
import { admins } from '../orderNotifications.ts';
import { SEVERITY_WEIGHT, type ListingInput } from './engine.ts';
import { normaliseReview } from './aiModeration.service.ts';

type Id = unknown;
/** Ids reach here as ObjectIds or strings (lean documents, requests). */
const oid = (id: Id) => id as mongoose.Types.ObjectId;

// ---------- Unified risk ----------

export type RiskSignal = keyof ModerationRiskBreakdown;

/** The one signal a hit belongs to. */
export const signalOf = (h: Pick<ModerationHit, 'source' | 'field'>): RiskSignal => {
  if (h.source === 'ai_text' || h.source === 'ai_image' || h.source === 'ai_review') return 'ai';
  if (h.source === 'image_hash') return 'photos';
  if (h.field === 'price') return 'price';
  return 'rules';
};

const signalScore = (hits: readonly ModerationHit[]) => Math.min(100, Math.round(hits.reduce((sum, h) => sum + SEVERITY_WEIGHT[h.severity] * h.confidence, 0)));

export const levelOf = (score: number, t: AiModerationConfig['thresholds'] = aiModerationConfig().thresholds): ModerationRiskLevel =>
  score >= t.critical ? 'CRITICAL' : score >= t.high ? 'HIGH' : score >= t.medium ? 'MEDIUM' : 'LOW';

export interface UnifiedRisk {
  score: number;
  level: ModerationRiskLevel;
  breakdown: ModerationRiskBreakdown;
}

/**
 * The unified score. The AI signal is the larger of what its hits add up to and the review's own score: the same
 * concern found both ways counts once.
 */
export const unifiedRisk = (hits: readonly ModerationHit[], aiReview: AiReview | null | undefined, cfg: AiModerationConfig = aiModerationConfig()): UnifiedRisk => {
  const by: Record<RiskSignal, ModerationHit[]> = { rules: [], ai: [], photos: [], price: [] };
  for (const h of hits) by[signalOf(h)].push(h);
  const breakdown: ModerationRiskBreakdown = {
    rules: signalScore(by.rules),
    ai: Math.max(signalScore(by.ai), aiReview ? aiReview.riskScore : 0),
    photos: signalScore(by.photos),
    price: signalScore(by.price),
  };
  const clear = (Object.keys(breakdown) as RiskSignal[]).reduce((p, k) => p * (1 - Math.min(1, (cfg.weights[k] * breakdown[k]) / 100)), 1);
  const score = Math.min(100, Math.max(0, Math.round(100 * (1 - clear))));
  return { score, level: levelOf(score, cfg.thresholds), breakdown };
};

/**
 * The status after the unified risk: never approved automatically when the risk is HIGH or CRITICAL, or when the
 * required AI review couldn't be done. Rejections and reviews already decided stay.
 */
export const finalStatus = (engineStatus: ModerationStatus, level: ModerationRiskLevel, aiMissing: boolean): ModerationStatus => {
  if (engineStatus === 'rejected' || engineStatus === 'pending_review' || engineStatus === 'changes_requested' || engineStatus === 'suspended') return engineStatus;
  if (level === 'CRITICAL') return 'pending_review';
  if (engineStatus === 'approved' && (level === 'HIGH' || aiMissing)) return 'pending_review';
  return engineStatus;
};

export const decisionOf = (status: ModerationStatus): ModerationFinalDecision =>
  status === 'approved'
    ? 'AUTO_APPROVED'
    : status === 'rejected'
      ? 'REJECTED'
      : status === 'changes_requested'
        ? 'CHANGES_REQUIRED'
        : status === 'suspended'
          ? 'SUSPENDED'
          : 'PENDING_ADMIN_REVIEW';

// ---------- AI review cache ----------

/** What the AI review reads, hashed: the same content is never reviewed twice (of this or any listing). */
export const reviewHash = (l: ListingInput, categoryPath: string[]) =>
  crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        aiModerationConfig().model,
        l.title,
        l.brand,
        l.category,
        l.subcategory,
        categoryPath,
        l.shortDescription,
        l.description,
        l.highlights,
        l.tags,
        l.price,
        l.oldPrice,
        aiModerationConfig().images ? l.images.map((i) => i.url) : [],
      ]),
    )
    .digest('hex');

/** An earlier valid review of exactly this content, within MODERATION_AI_CACHE_DAYS; null when there is none. */
export const cachedReview = async (hash: string): Promise<AiReview | null> => {
  const days = aiModerationConfig().cacheDays;
  if (!days || !hash) return null;
  const found = (await ModerationResult.findOne({ contentHash: hash, aiState: 'ok', createdAt: { $gte: new Date(Date.now() - days * 86_400_000) } })
    .sort({ createdAt: -1 })
    .select('aiReview')
    .lean()) as { aiReview?: unknown } | null;
  return found?.aiReview ? normaliseReview(found.aiReview) : null;
};

// ---------- Jobs ----------

const PRIORITY_NUMBER: Record<ModerationJobPriority, number> = { high: 1, normal: 5, low: 8 };
/** Sellers who fixed a listing wait for it first, then new listings, then edits and re-analyses. */
const TYPE_NUMBER: Record<ModerationJobType, number> = { resubmit: 3, create: 4, update: 5, reanalyze: 5, retry: 5 };

export const priorityNumber = (type: ModerationJobType, priority?: ModerationJobPriority) => (priority ? PRIORITY_NUMBER[priority] : TYPE_NUMBER[type]);
export const priorityName = (n: number): ModerationJobPriority => (n <= 3 ? 'high' : n >= 8 ? 'low' : 'normal');

export const workerName = () => `moderation:${os.hostname()}:${process.pid}`;

/** The jobId of the check of a save: deterministic, so the same save can't queue the same check twice. */
export const saveJobId = (productId: Id, rev: string) => `${String(productId)}:${rev}`;

/** Ends the listing's active jobs, e.g. when a newer version is queued or an admin decides. */
export const cancelActiveJobs = async (productId: Id, reason: string, except?: string) => {
  const now = new Date();
  await ModerationJob.updateMany(
    { product: oid(productId), active: true, ...(except && { jobId: { $ne: except } }) },
    { $set: { status: 'CANCELLED', active: false, cancelledReason: reason.slice(0, 500), completedAt: now, nextRetryAt: null } },
  );
};

export interface EnqueueInput {
  productId: Id;
  sellerId: Id | null;
  rev: string;
  type: ModerationJobType;
  parts: { text: boolean; images: boolean; photos: boolean; review: boolean };
  priority?: ModerationJobPriority;
  requestedBy?: Id | null;
  /** Default: the jobId of the save. */
  jobId?: string;
}

/**
 * Records a queued job (ListingModeration.job is set by the caller). Older active jobs of the listing are cancelled
 * as superseded. Never throws: the check runs either way, only its record would be missing.
 */
export const recordQueuedJob = async (j: EnqueueInput) => {
  const jobId = j.jobId ?? saveJobId(j.productId, j.rev);
  const priority = priorityName(priorityNumber(j.type, j.priority));
  try {
    await cancelActiveJobs(j.productId, 'Superseded by a newer check of the listing', jobId);
    await ModerationJob.updateOne(
      { jobId },
      {
        $setOnInsert: {
          jobId,
          product: j.productId,
          seller: j.sellerId,
          rev: j.rev,
          moderationType: j.type,
          priority,
          status: 'QUEUED',
          active: true,
          parts: j.parts,
          maximumAttempts: aiModerationConfig().jobMaxAttempts,
          queuedAt: new Date(),
          requestedBy: j.requestedBy ?? null,
        },
      },
      { upsert: true },
    );
  } catch (err) {
    console.error('[moderation] job not recorded:', (err as Error).message);
  }
  return jobId;
};

/** A worker took the job. */
export const markProcessing = async (jobId: string | null | undefined) => {
  if (!jobId) return;
  const now = new Date();
  try {
    await ModerationJob.updateOne({ jobId, active: true, startedAt: null }, { $set: { startedAt: now } });
    await ModerationJob.updateOne({ jobId, active: true }, { $set: { status: 'PROCESSING', nextRetryAt: null, worker: workerName() }, $inc: { attemptsMade: 1 } });
  } catch {
    /* only the record: the check goes on */
  }
};

/** A temporary failure: tried again at `retryAt`. */
export const markRetrying = async (jobId: string | null | undefined, error: string, retryAt: Date, aiFailed = false) => {
  if (!jobId) return;
  await ModerationJob.updateOne(
    { jobId, active: true },
    { $set: { status: 'RETRYING', lastError: error.slice(0, 300), nextRetryAt: retryAt }, ...(aiFailed && { $inc: { 'aiUsage.failures': 1, 'aiUsage.calls': 1 } }) },
  ).catch(() => {});
};

/** The listing changed or was decided meanwhile: nothing to do. */
export const markCancelled = async (jobId: string | null | undefined, reason: string) => {
  if (!jobId) return;
  await ModerationJob.updateOne({ jobId, active: true }, { $set: { status: 'CANCELLED', active: false, cancelledReason: reason.slice(0, 500), completedAt: new Date(), nextRetryAt: null } }).catch(() => {});
};

export interface AiUsageRecord {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  cached: boolean;
  durationMs: number | null;
  /** Calls made in this attempt (0 for a cached review), and how many of them failed. */
  calls: number;
  failures: number;
}

export const NO_AI_USAGE: AiUsageRecord = { model: null, inputTokens: 0, outputTokens: 0, costUsd: 0, cached: false, durationMs: null, calls: 0, failures: 0 };

export interface CheckOutcome {
  productId: Id;
  sellerId: Id | null;
  title: string;
  rev: string;
  jobId: string | null;
  status: ModerationStatus;
  hits: ModerationHit[];
  risk: UnifiedRisk;
  aiState: AiCheckState;
  aiReview: AiReview | null;
  aiError: string | null;
  aiUsage: AiUsageRecord;
  contentHash: string;
  durationMs: number | null;
}

/**
 * Saves the result of a check, completes its job (when it has one) and alerts admins of a critical listing. Never
 * throws: the listing's state is already saved, this is its history.
 */
export const recordResult = async (o: CheckOutcome) => {
  try {
    const job = o.jobId ? ((await ModerationJob.findOne({ jobId: o.jobId }).select('_id').lean()) as { _id: mongoose.Types.ObjectId } | null) : null;
    const categories = [...new Set(o.hits.filter((h) => h.appliedAction !== 'allow').map((h) => h.category))];
    const [result] = await ModerationResult.create([{
      product: oid(o.productId),
      seller: o.sellerId ? oid(o.sellerId) : null,
      job: job?._id ?? null,
      jobId: o.jobId,
      rev: o.rev,
      contentHash: o.contentHash,
      overallRiskScore: o.risk.score,
      riskLevel: o.risk.level,
      finalDecision: decisionOf(o.status),
      status: o.status,
      breakdown: o.risk.breakdown,
      aiState: o.aiState,
      aiReview: o.aiReview,
      aiError: o.aiError,
      hits: o.hits,
      categories,
      aiUsage: { model: o.aiUsage.model, inputTokens: o.aiUsage.inputTokens, outputTokens: o.aiUsage.outputTokens, costUsd: o.aiUsage.costUsd, cached: o.aiUsage.cached, durationMs: o.aiUsage.durationMs },
    }]);
    await ListingModeration.updateOne({ product: oid(o.productId), rev: o.rev }, { $set: { riskScore: o.risk.score, riskLevel: o.risk.level, lastResult: result._id } });
    if (o.jobId) {
      await ModerationJob.updateOne(
        { jobId: o.jobId },
        {
          $set: {
            status: 'COMPLETED',
            active: false,
            completedAt: new Date(),
            nextRetryAt: null,
            result: result._id,
            riskScore: o.risk.score,
            riskLevel: o.risk.level,
            finalDecision: decisionOf(o.status),
            categories,
            aiState: o.aiState,
            'aiUsage.model': o.aiUsage.model,
            'aiUsage.cached': o.aiUsage.cached,
            durationMs: o.durationMs,
          },
          $inc: { 'aiUsage.inputTokens': o.aiUsage.inputTokens, 'aiUsage.outputTokens': o.aiUsage.outputTokens, 'aiUsage.costUsd': o.aiUsage.costUsd, 'aiUsage.calls': o.aiUsage.calls, 'aiUsage.failures': o.aiUsage.failures },
        },
      );
    }
    if (o.risk.level === 'CRITICAL') {
      await sendToAdmins(`moderation-alert:critical:${String(o.productId)}:${o.rev}`, criticalListingNotice({ productId: String(o.productId), title: o.title, score: o.risk.score }));
    }
  } catch (err) {
    console.error('[moderation] result not recorded:', (err as Error).message);
  }
};

/**
 * A check decided while saving (nothing for the background): its job is recorded as completed at once, so every
 * check is in the moderation center and its statistics.
 */
export const recordInstantCheck = async (o: Omit<CheckOutcome, 'jobId' | 'aiState' | 'aiReview' | 'aiError' | 'aiUsage' | 'contentHash'> & { type: ModerationJobType; aiState: AiCheckState }) => {
  const jobId = saveJobId(o.productId, o.rev);
  try {
    await cancelActiveJobs(o.productId, 'Superseded by a newer check of the listing', jobId);
    const now = new Date();
    await ModerationJob.updateOne(
      { jobId },
      {
        $setOnInsert: {
          jobId,
          product: o.productId,
          seller: o.sellerId,
          rev: o.rev,
          moderationType: o.type,
          priority: priorityName(priorityNumber(o.type)),
          status: 'PROCESSING',
          active: false,
          maximumAttempts: aiModerationConfig().jobMaxAttempts,
          queuedAt: now,
          startedAt: now,
          attemptsMade: 1,
          worker: 'api',
        },
      },
      { upsert: true },
    );
  } catch (err) {
    console.error('[moderation] job not recorded:', (err as Error).message);
  }
  await recordResult({ ...o, jobId, aiReview: null, aiError: null, aiUsage: NO_AI_USAGE, contentHash: '' });
};

// ---------- Dead letter ----------

/**
 * A job that crashed too often: it leaves the queue and the listing waits for an admin (never published unchecked).
 * Admins are told once per job.
 */
export const failJob = async (doc: { _id: unknown; product: unknown; seller: unknown; status: ModerationStatus; rev: string; job: { jobId?: string | null; lockToken?: string | null } }, token: string, error: string, attempts: number) => {
  const now = new Date();
  const held: ModerationStatus = doc.status === 'rejected' || doc.status === 'changes_requested' ? doc.status : 'pending_review';
  const moved = await ListingModeration.updateOne(
    { _id: doc._id, rev: doc.rev, 'job.lockToken': token },
    {
      $set: {
        status: held,
        requiresManualReview: true,
        providerError: error.slice(0, 300),
        checkedAt: now,
        'job.due': false,
        'job.lockedUntil': null,
        'job.lockToken': null,
        'job.lastError': error.slice(0, 300),
      },
    },
  );
  if (!moved.modifiedCount) return false;
  await Product.updateOne({ _id: oid(doc.product), 'moderation.rev': doc.rev }, { $set: { 'moderation.status': held, 'moderation.checkedAt': now } });
  const jobId = doc.job.jobId ?? null;
  if (jobId) {
    await ModerationJob.updateOne({ jobId }, { $set: { status: 'FAILED', active: false, lastError: error.slice(0, 300), completedAt: now, nextRetryAt: null } }).catch(() => {});
    const product = (await Product.findById(oid(doc.product)).select('title').lean()) as { title?: string } | null;
    if ((await ModerationJob.updateOne({ jobId, alertsSent: { $ne: 'failed' } }, { $push: { alertsSent: 'failed' } })).modifiedCount) {
      await sendToAdmins(`moderation-alert:failed:${jobId}`, jobFailedNotice({ jobId, title: product?.title ?? 'A listing', attempts, error: error.slice(0, 80) }));
    }
  }
  return held;
};

// ---------- Admin alerts ----------

const sendToAdmins = async (key: string, notice: Parameters<typeof notifyMany>[2]) => {
  try {
    const ids = await admins();
    if (ids.length) await notifyMany(ids, key, notice);
  } catch (err) {
    console.error('[moderation] admin alert not sent:', (err as Error).message);
  }
};

// ---------- Monitor & heartbeat ----------

const counters = { processed: 0, failed: 0, startedAt: new Date() };

/** worker.ts: one check finished (or failed). */
export const countCheck = (ok: boolean) => {
  if (ok) counters.processed++;
  else counters.failed++;
};

export const beat = async () => {
  const name = workerName();
  await WorkerHeartbeat.updateOne(
    { name },
    { $set: { kind: 'moderation', host: os.hostname(), pid: process.pid, startedAt: counters.startedAt, beatAt: new Date(), processed: counters.processed, failed: counters.failed } },
    { upsert: true },
  );
};

/**
 * Looks at the queue: jobs whose listing no longer waits for them are closed, and admins are alerted of a backlog,
 * a stuck queue or a failing AI provider, each at most once an hour. Never throws.
 */
export const monitorQueue = async () => {
  try {
    const cfg = aiModerationConfig();
    await beat();
    await closeOrphanJobs();
    const hour = new Date().toISOString().slice(0, 13);
    const waiting: Record<string, unknown> = { status: { $in: ['QUEUED', 'RETRYING'] } };
    const [queued, oldest, aiFailures] = await Promise.all([
      ModerationJob.countDocuments(waiting),
      ModerationJob.findOne(waiting).sort({ queuedAt: 1 }).select('queuedAt').lean() as Promise<{ queuedAt: Date } | null>,
      ModerationJob.aggregate<{ n: number }>([{ $match: { updatedAt: { $gte: new Date(Date.now() - 3_600_000) }, 'aiUsage.failures': { $gt: 0 } } }, { $group: { _id: null, n: { $sum: '$aiUsage.failures' } } }]),
    ]);
    if (queued > cfg.backlogAlert) await sendToAdmins(`moderation-alert:backlog:${hour}`, backlogNotice(queued));
    if (oldest) {
      const minutes = Math.floor((Date.now() - new Date(oldest.queuedAt).getTime()) / 60_000);
      if (minutes >= cfg.stuckMinutes) await sendToAdmins(`moderation-alert:stuck:${hour}`, stuckQueueNotice(minutes));
    }
    const failures = aiFailures[0]?.n ?? 0;
    if (cfg.enabled && failures >= cfg.aiFailureAlert) await sendToAdmins(`moderation-alert:ai:${hour}`, aiFailuresNotice(failures));
  } catch (err) {
    console.error('[moderation] monitor error:', (err as Error).message);
  }
};

/** Active jobs whose listing isn't queued for them any more (an admin decided, the product was deleted). */
const closeOrphanJobs = async () => {
  const active = (await ModerationJob.find({ active: true, status: { $in: [...ACTIVE_JOB_STATUSES] }, updatedAt: { $lt: new Date(Date.now() - 60_000) } })
    .select('jobId product')
    .limit(200)
    .lean()) as { jobId: string; product: unknown }[];
  if (!active.length) return;
  const records = (await ListingModeration.find({ product: { $in: active.map((j) => oid(j.product)) } })
    .select('product job.due job.jobId')
    .lean()) as unknown as { product: unknown; job?: { due?: boolean; jobId?: string | null } }[];
  const queuedFor = new Map(records.map((r) => [String(r.product), r.job?.due ? (r.job.jobId ?? null) : null]));
  const orphans = active.filter((j) => queuedFor.get(String(j.product)) !== j.jobId).map((j) => j.jobId);
  if (orphans.length) {
    await ModerationJob.updateMany({ jobId: { $in: orphans }, active: true }, { $set: { status: 'CANCELLED', active: false, cancelledReason: 'The listing is no longer waiting for this check', completedAt: new Date(), nextRetryAt: null } });
  }
};
