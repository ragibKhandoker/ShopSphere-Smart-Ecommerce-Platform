// Automatic listing moderation (docs/LISTING_MODERATION.md): /api/v1/admin/moderation and /api/v1/seller/moderation.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';
import type { SellerModerationCheck } from './moderationJobs.ts';

/**
 * Where a listing stands. Only `approved` (and products from before moderation, which have no status) can be seen in
 * the shop. `checking`: the background check (AI text / image provider) hasn't finished yet. `suspended`: an admin
 * took a listing off sale (docs/AI_MODERATION_QUEUE.md); the seller's edits don't bring it back, only an admin.
 */
export type ModerationStatus = 'checking' | 'approved' | 'flagged' | 'pending_review' | 'rejected' | 'changes_requested' | 'suspended';

export type ModerationCategory = 'spam' | 'abuse' | 'banned' | 'restricted' | 'misleading' | 'fraud' | 'duplicate' | 'manipulation';
export type ModerationSeverity = 'low' | 'medium' | 'high' | 'critical';
/** What a rule asks for when it matches. allow: a warning only. */
export type ModerationAction = 'allow' | 'flag' | 'review' | 'reject';
/** keywords / pattern: lists an admin writes. builtin: one of the analyzers (`analyzer`). */
export type ModerationDetectionType = 'keywords' | 'pattern' | 'builtin';
export type ModerationAnalyzer =
  | 'keyword_stuffing'
  | 'formatting'
  | 'promotional_phrases'
  | 'repetitive_content'
  | 'link_shortener'
  | 'external_links'
  | 'phishing_links'
  | 'payment_links'
  | 'contact_info'
  | 'duplicate_listing'
  | 'copied_description'
  | 'price_anomaly'
  | 'inflated_discount'
  | 'ai_text'
  | 'ai_image'
  // Copied-photo detection: another listing's photo, or the seller's own.
  | 'copied_photo'
  | 'own_photo_duplicate'
  // Odd-price detection (docs/PRICE_ANOMALY.md): high / critical risk, and medium risk.
  | 'price_risk_high'
  | 'price_risk_medium'
  // AI product review (docs/AI_MODERATION_QUEUE.md): the model's findings, and a category that doesn't fit the product.
  | 'ai_review'
  | 'ai_category_mismatch';
/** Which part of the listing a rule reads. */
export type ModerationField = 'title' | 'brand' | 'category' | 'description' | 'highlights' | 'tags' | 'sku' | 'price' | 'images';
/** Who decided: the engine, or an admin. */
export type ModerationDecider = 'system' | 'admin';
export type ModerationProviderState = 'not_used' | 'pending' | 'ok' | 'failed' | 'skipped';

export interface ModerationRequirements {
  sellerVerification: boolean;
  /** Documents the seller has to provide, e.g. "Drug licence". */
  documentation: string[];
  adminApproval: boolean;
}

/** One rule that matched, as admins see it. */
export interface ModerationHit {
  ruleId: string;
  name: string;
  category: ModerationCategory;
  severity: ModerationSeverity;
  /** 0-1: how sure the rule is. 1 for an exact keyword or pattern. */
  confidence: number;
  reason: string;
  action: ModerationAction;
  /** The action after the context checks (e.g. a book about the subject): what the decision used. */
  appliedAction: ModerationAction;
  field: ModerationField | null;
  /** What matched, shortened. Admins only. */
  evidence: string;
  source: 'rules' | 'ai_text' | 'ai_image' | 'image_hash' | 'ai_review';
  /** Why the action was softened, when it was. */
  contextNote: string | null;
}

/** What a seller is told: never the rule's keywords, patterns or scores. */
export interface SellerModerationReason {
  category: ModerationCategory;
  message: string;
  policyReference: string;
  requirements: ModerationRequirements | null;
}

export interface ModerationDecision {
  status: Exclude<ModerationStatus, 'checking'> | 'checking';
  score: number;
  categories: ModerationCategory[];
  hits: ModerationHit[];
  requiresManualReview: boolean;
}

// ---------- Listing state ----------

/** The moderation part of a product, for its seller. */
export interface SellerModerationSummary {
  status: ModerationStatus;
  /** The sentence to show, e.g. "Your product is waiting for administrator review." */
  message: string;
  reasons: SellerModerationReason[];
  /** What the reviewing admin wrote to the seller (rejection reason, requested changes). */
  feedback: string;
  /** The seller may edit the product to have it checked again. */
  canResubmit: boolean;
  updatedAt: IsoDate | null;
}

export interface ModerationHistoryEntry {
  id: string;
  action: ModerationAuditAction;
  actorRole: 'system' | 'admin' | 'seller';
  previousStatus: ModerationStatus | null;
  newStatus: ModerationStatus | null;
  /** For sellers: the reason meant for them; for admins: the full note. */
  reason: string;
  ruleIds: string[];
  actorName?: string;
  at: IsoDate;
}

export type ModerationAuditAction =
  | 'auto_decision'
  | 'approve'
  | 'reject'
  | 'request_changes'
  | 'escalate'
  | 'resubmit'
  | 'provider_failed'
  | 'rule_created'
  | 'rule_updated'
  | 'rule_deleted'
  | 'rule_archived'
  // Copied-photo detection (docs/COPIED_PHOTOS.md): an admin's decision about a photo match.
  | 'photo_authorized'
  | 'photo_false_positive'
  | 'photo_flagged'
  | 'photo_confirmed'
  | 'photo_whitelisted'
  // The moderation job queue (docs/AI_MODERATION_QUEUE.md).
  | 'job_retried'
  | 'job_cancelled'
  | 'job_failed'
  | 'reanalyzed'
  | 'suspend'
  | 'evidence_requested'
  | 'false_positive'
  | 'note';

// ---------- Seller API ----------

export interface SellerModerationListing {
  productId: string;
  title: string;
  image: string;
  category: string;
  moderation: SellerModerationSummary;
}

export type SellerModerationFilter = 'all' | 'attention' | ModerationStatus;

export interface SellerModerationQuery {
  status?: SellerModerationFilter;
  page?: number;
  limit?: number;
}

/** GET /seller/moderation/listings */
export type SellerModerationListResponse = PaginatedResponse<'listings', SellerModerationListing> & {
  counts: Record<'attention' | ModerationStatus, number>;
};

/** GET /seller/moderation/listings/:productId */
export type SellerModerationDetailResponse = ApiOk<{ listing: SellerModerationListing; history: ModerationHistoryEntry[]; check: SellerModerationCheck | null }>;

// ---------- Admin: rules ----------

export interface ModerationRule {
  id: string;
  ruleId: string;
  name: string;
  category: ModerationCategory;
  description: string;
  severity: ModerationSeverity;
  detectionType: ModerationDetectionType;
  analyzer: ModerationAnalyzer | null;
  keywords: string[];
  patterns: string[];
  /** Phrases that cancel a match nearby (e.g. "toy" for a weapon word); trusted domains for the link rule. */
  exceptions: string[];
  /** Category slugs the rule is about (restricted items), or [] for every category. */
  productTypes: string[];
  /** Category slugs where a match is read as a discussion of the subject (books, toys), sent to review instead. */
  contextCategories: string[];
  fields: ModerationField[];
  /** 0-1. Analyzers: their sensitivity; AI: the provider score from which it counts. */
  threshold: number;
  action: ModerationAction;
  enabled: boolean;
  /** Ships with ShopSphere: can be changed and turned off, never deleted. */
  system: boolean;
  /** A core marketplace policy: turning it off or lowering it needs a reason. */
  protected: boolean;
  archived: boolean;
  policyReference: string;
  sellerMessage: string;
  requirements: ModerationRequirements | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  /** Rule performance over the last 90 days. */
  stats?: { hits: number; listings: number; overturned: number; upheld: number };
}

export interface ModerationRuleRequest {
  ruleId?: string;
  name: string;
  category: ModerationCategory;
  description?: string;
  severity: ModerationSeverity;
  detectionType: Exclude<ModerationDetectionType, 'builtin'>;
  keywords?: string[];
  patterns?: string[];
  exceptions?: string[];
  productTypes?: string[];
  contextCategories?: string[];
  fields?: ModerationField[];
  threshold?: number;
  action: ModerationAction;
  enabled?: boolean;
  policyReference?: string;
  sellerMessage?: string;
  requirements?: ModerationRequirements | null;
}

export type ModerationRuleUpdate = Partial<Omit<ModerationRuleRequest, 'ruleId' | 'detectionType'>> & {
  /** Needed to turn off or soften a protected rule. */
  changeReason?: string;
};

export interface ModerationRulesQuery {
  category?: ModerationCategory;
  search?: string;
  includeArchived?: boolean;
}

export type ModerationRulesResponse = ApiOk<{ rules: ModerationRule[] }>;
export type ModerationRuleResponse = ApiOk<{ rule: ModerationRule }>;
export type ModerationRuleDeleteResponse = ApiOk<{ deleted: boolean; archived: boolean }>;

/** POST /admin/moderation/rules/preview: what the rules would decide for a listing, without saving anything. */
export interface ModerationPreviewRequest {
  title: string;
  description?: string;
  brand?: string;
  category?: string;
  tags?: string[];
  highlights?: string[];
  price?: number;
  oldPrice?: number;
}
export type ModerationPreviewResponse = ApiOk<{ decision: ModerationDecision; reasons: SellerModerationReason[] }>;

// ---------- Admin: queue & review ----------

export type ModerationQueueFilter = 'all' | 'attention' | ModerationStatus;

export interface ModerationQueueQuery {
  status?: ModerationQueueFilter;
  category?: ModerationCategory;
  severity?: ModerationSeverity;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ModerationQueueItem {
  productId: string;
  title: string;
  image: string;
  category: string;
  seller: { id: string; name: string; shopName: string } | null;
  status: ModerationStatus;
  categories: ModerationCategory[];
  severity: ModerationSeverity | null;
  score: number;
  decidedBy: ModerationDecider;
  detectedAt: IsoDate;
}

export type ModerationQueueResponse = PaginatedResponse<'items', ModerationQueueItem> & {
  counts: Record<'all' | 'attention' | ModerationStatus, number>;
};

export interface ModerationListingProduct {
  id: string;
  title: string;
  brand: string;
  category: string;
  subcategory: string;
  sku: string;
  shortDescription: string;
  description: string;
  highlights: string[];
  tags: string[];
  price: number;
  oldPrice: number | null;
  stock: number;
  status: string;
  visibility: string;
  images: string[];
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface ModerationSellerInfo {
  id: string;
  name: string;
  shopName: string;
  shopSlug: string;
  sellerStatus: string;
  joinedAt: IsoDate | null;
  products: number;
  /** This seller's listings that were rejected / sent to review before. */
  rejected: number;
  inReview: number;
}

export interface ModerationListingDetail {
  product: ModerationListingProduct;
  seller: ModerationSellerInfo | null;
  status: ModerationStatus;
  score: number;
  categories: ModerationCategory[];
  hits: ModerationHit[];
  reasons: SellerModerationReason[];
  provider: { name: string; state: ModerationProviderState; error: string | null };
  requiresManualReview: boolean;
  decidedBy: ModerationDecider;
  reviewedBy: string | null;
  reviewedAt: IsoDate | null;
  feedback: string;
  processingMs: number | null;
  checkedAt: IsoDate | null;
  history: ModerationHistoryEntry[];
}

export type ModerationListingResponse = ApiOk<{ listing: ModerationListingDetail }>;

export interface ModerationDecisionRequest {
  /** Required to reject, request changes or escalate; optional to approve. Sellers see it except for escalations. */
  reason?: string;
}

export type ModerationDecisionResponse = ApiOk<{ status: ModerationStatus; message: string }>;

// ---------- Admin: analytics & audit ----------

export interface ModerationAnalyticsQuery {
  days?: number;
}

export interface ModerationDailyPoint {
  date: string;
  approved: number;
  flagged: number;
  pending_review: number;
  rejected: number;
}

export interface ModerationAnalyticsResponse extends ApiOk {
  days: number;
  totals: {
    analyzed: number;
    approved: number;
    flagged: number;
    pendingReview: number;
    rejected: number;
    changesRequested: number;
    checking: number;
    spam: number;
    abuse: number;
    banned: number;
    restricted: number;
    falsePositives: number;
  };
  /** Over the automated decisions of the period. null: there were none. */
  rates: {
    approval: number | null;
    rejection: number | null;
    flag: number | null;
    manualReview: number | null;
    spam: number | null;
    abuse: number | null;
    banned: number | null;
    /** Admin approvals of listings the engine had held back, over every admin decision on such listings. */
    falsePositive: number | null;
  };
  avgProcessingMs: number | null;
  automated: number;
  human: number;
  daily: ModerationDailyPoint[];
  moderatorDecisions: Record<'approve' | 'reject' | 'request_changes' | 'escalate', number>;
  categories: { category: ModerationCategory; count: number }[];
  topRules: { ruleId: string; name: string; hits: number }[];
}

export interface ModerationAuditQuery {
  productId?: string;
  action?: ModerationAuditAction;
  actorRole?: 'system' | 'admin' | 'seller';
  page?: number;
  limit?: number;
}

export interface ModerationAuditEntry extends ModerationHistoryEntry {
  productId: string | null;
  productTitle: string;
  sellerId: string | null;
  actorId: string | null;
}

export type ModerationAuditResponse = PaginatedResponse<'logs', ModerationAuditEntry>;
