// The AI product moderation job queue (docs/AI_MODERATION_QUEUE.md): /api/v1/admin/moderation/jobs,
// /api/v1/admin/moderation/queue/stats, /api/v1/admin/moderation/listings/:productId/(review|reanalyze) and
// /api/v1/seller/moderation/(overview|listings/:productId/resubmit).
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';
import type { ModerationCategory, ModerationHit, ModerationSeverity, ModerationStatus } from './listingModeration.ts';

/** Where one check of one listing version stands. */
export type ModerationJobStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'RETRYING' | 'CANCELLED';
/** Why the check was queued. */
export type ModerationJobType = 'create' | 'update' | 'resubmit' | 'reanalyze' | 'retry';
export type ModerationJobPriority = 'high' | 'normal' | 'low';
/** The unified risk: LOW < 25 ≤ MEDIUM < 50 ≤ HIGH < 75 ≤ CRITICAL (thresholds configurable). */
export type ModerationRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ModerationFinalDecision = 'AUTO_APPROVED' | 'PENDING_ADMIN_REVIEW' | 'CHANGES_REQUIRED' | 'REJECTED' | 'SUSPENDED';
/** What became of the AI review of this check. cached: an earlier answer for the same content was reused. */
export type AiCheckState = 'ok' | 'cached' | 'failed' | 'refused' | 'not_used' | 'skipped';

export type AiFindingType =
  | 'prohibited_item'
  | 'counterfeit'
  | 'misleading_claim'
  | 'unsafe_product'
  | 'adult_content'
  | 'hate_or_abuse'
  | 'spam'
  | 'off_platform_contact'
  | 'category_mismatch'
  | 'image_mismatch'
  | 'other';

export interface AiReviewFinding {
  type: AiFindingType;
  severity: ModerationSeverity;
  /** 0-1. */
  confidence: number;
  field: 'title' | 'description' | 'brand' | 'category' | 'images' | 'other';
  reason: string;
}

/** The AI model's structured review of a listing (validated before it is stored). Admins only. */
export interface AiReview {
  isSafe: boolean;
  /** 0-100. */
  riskScore: number;
  riskLevel: ModerationRiskLevel;
  summary: string;
  findings: AiReviewFinding[];
  categoryConsistency: { consistent: boolean; suggestedCategory: string; confidence: number };
  brandClaim: { brand: string; authenticityConcern: boolean; reason: string };
  recommendedAction: 'approve' | 'review' | 'reject';
  /** The listing text tried to give the model instructions. */
  promptInjectionDetected: boolean;
}

/** 0-100 per signal; each hit counts in exactly one. */
export interface ModerationRiskBreakdown {
  rules: number;
  ai: number;
  photos: number;
  price: number;
}

export interface AiUsageSummary {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  /** Estimated from MODERATION_AI_*_COST_PER_MTOK. */
  costUsd: number;
  cached: boolean;
  durationMs: number | null;
}

export interface ModerationJobItem {
  jobId: string;
  productId: string;
  product: { title: string; image: string; category: string } | null;
  seller: { id: string; name: string; shopName: string } | null;
  moderationType: ModerationJobType;
  priority: ModerationJobPriority;
  status: ModerationJobStatus;
  attemptsMade: number;
  maximumAttempts: number;
  queuedAt: IsoDate;
  startedAt: IsoDate | null;
  completedAt: IsoDate | null;
  nextRetryAt: IsoDate | null;
  lastError: string | null;
  cancelledReason: string | null;
  /** The listing's moderation status now. */
  moderationStatus: ModerationStatus | null;
  riskScore: number | null;
  riskLevel: ModerationRiskLevel | null;
  finalDecision: ModerationFinalDecision | null;
  categories: ModerationCategory[];
  aiState: AiCheckState | null;
  durationMs: number | null;
}

export interface ModerationResultView {
  id: string;
  jobId: string | null;
  overallRiskScore: number;
  riskLevel: ModerationRiskLevel;
  finalDecision: ModerationFinalDecision;
  status: ModerationStatus;
  breakdown: ModerationRiskBreakdown;
  aiState: AiCheckState;
  aiReview: AiReview | null;
  aiError: string | null;
  hits: ModerationHit[];
  aiUsage: AiUsageSummary;
  reviewAction: ModerationReviewAction | null;
  reviewedBy: string | null;
  reviewedAt: IsoDate | null;
  createdAt: IsoDate;
}

export interface ModerationJobDetail {
  job: ModerationJobItem;
  result: ModerationResultView | null;
  /** The listing's other checks, newest first. */
  otherJobs: ModerationJobItem[];
  /** The listing's current version is the one this job checked. */
  current: boolean;
}

// ---------- Admin API ----------

export type ModerationJobSort = 'risk' | 'critical' | 'oldest' | 'newest' | 'failed';

export interface ModerationJobsQuery {
  status?: ModerationJobStatus;
  riskLevel?: ModerationRiskLevel;
  moderationStatus?: ModerationStatus;
  /** A detection category found by the check. */
  category?: ModerationCategory;
  /** One listing's checks (product id). */
  product?: string;
  /** The product's shop category (exact name). */
  productCategory?: string;
  /** Seller name or shop name. */
  seller?: string;
  /** Product title. */
  search?: string;
  from?: string;
  to?: string;
  sort?: ModerationJobSort;
  page?: number;
  limit?: number;
}

/** GET /admin/moderation/jobs */
export type ModerationJobsResponse = PaginatedResponse<'jobs', ModerationJobItem>;
/** GET /admin/moderation/jobs/:jobId */
export type ModerationJobResponse = ApiOk<{ detail: ModerationJobDetail }>;

export interface ModerationJobActionRequest {
  /** Why (audit log). */
  reason: string;
}

export interface ModerationReanalyzeRequest {
  reason: string;
  priority?: ModerationJobPriority;
}

/** POST /admin/moderation/jobs/:jobId/(retry|cancel), POST /admin/moderation/listings/:productId/reanalyze */
export type ModerationJobActionResponse = ApiOk<{ job: ModerationJobItem; message: string }>;

export type ModerationReviewAction = 'approve' | 'reject' | 'request_changes' | 'request_evidence' | 'false_positive' | 'suspend' | 'note';

export interface ModerationReviewRequest {
  action: ModerationReviewAction;
  /** Required for every action; sellers see it except for notes. */
  reason: string;
}

/** PATCH /admin/moderation/listings/:productId/review */
export type ModerationReviewResponse = ApiOk<{ status: ModerationStatus; message: string }>;

export interface ModerationWorkerHealth {
  name: string;
  host: string;
  pid: number;
  startedAt: IsoDate;
  beatAt: IsoDate;
  /** A heartbeat in the last 2 minutes. */
  alive: boolean;
  processed: number;
  failed: number;
}

export interface ModerationQueueStats {
  jobs: Record<ModerationJobStatus, number> & { total: number };
  listings: { pendingReview: number; highRisk: number; critical: number; autoApproved: number; rejected: number; suspended: number };
  oldestQueuedAt: IsoDate | null;
  avgProcessingMs: number | null;
  processedLastHour: number;
  failedLastDay: number;
  workers: ModerationWorkerHealth[];
  ai: {
    enabled: boolean;
    provider: string;
    model: string | null;
    /** Over `days`. */
    days: number;
    calls: number;
    cachedCalls: number;
    failures: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  };
  thresholds: { medium: number; high: number; critical: number };
}

/** GET /admin/moderation/queue/stats */
export type ModerationQueueStatsResponse = ApiOk<{ stats: ModerationQueueStats }>;

// ---------- Seller API ----------

/** The background check of a seller's listing: never scores or AI findings. */
export interface SellerModerationCheck {
  status: ModerationJobStatus;
  moderationType: ModerationJobType;
  queuedAt: IsoDate;
  completedAt: IsoDate | null;
}

/** GET /seller/moderation/overview */
export type SellerModerationOverviewResponse = ApiOk<{
  counts: Record<'all' | ModerationStatus, number>;
  /** Listings whose check is queued or running. */
  checking: number;
}>;

export interface SellerResubmitRequest {
  /** What the seller changed or wants the admin to know. */
  note?: string;
}

/** POST /seller/moderation/listings/:productId/resubmit */
export type SellerResubmitResponse = ApiOk<{ status: ModerationStatus; message: string }>;
