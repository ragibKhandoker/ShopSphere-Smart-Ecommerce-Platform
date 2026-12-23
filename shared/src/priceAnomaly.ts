// Odd-price detection (docs/PRICE_ANOMALY.md): a seller's listed price compared with similar products, a 0-100 risk
// score, the price-review queue for admins, and each product's price history.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

export type PriceRiskLevel = 'NORMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type PriceAnomalyType = 'NONE' | 'UNUSUALLY_LOW_PRICE' | 'UNUSUALLY_HIGH_PRICE' | 'EXTREME_PRICE_CHANGE' | 'INVALID_PRICE' | 'INSUFFICIENT_DATA';
/** What would happen to the listing with this price (the moderation rules decide in the end). */
export type PriceListingStatus = 'APPROVED' | 'FLAGGED' | 'PENDING_PRICE_REVIEW' | 'REJECTED';
/** Which comparable products the price was measured against, most specific first. */
export type PriceComparisonLevel = 'brand_model' | 'subcategory_specs' | 'subcategory' | 'category' | 'none';
/** New, used or refurbished: products are only compared with products in the same condition. */
export type ProductCondition = 'new' | 'used' | 'refurbished';

/**
 * open statuses: pending (high / critical: waiting for an admin), flagged (medium), clarification_requested.
 * Closed: approved, rejected, false_positive, resolved (the seller changed the price and it is no longer unusual).
 */
export type PriceReviewStatus = 'pending' | 'flagged' | 'clarification_requested' | 'approved' | 'rejected' | 'false_positive' | 'resolved';
export type PriceReviewAction = 'approve' | 'reject' | 'request_clarification' | 'false_positive' | 'note';

/** A price analysis as a seller sees it: no other seller's data, only aggregate prices. */
export interface PriceAnalysis {
  riskScore: number;
  riskLevel: PriceRiskLevel;
  anomalyType: PriceAnomalyType;
  status: PriceListingStatus;
  listedPrice: number;
  /** Median price of the comparable products; null without enough of them. */
  referenceMedianPrice: number | null;
  /** What comparable products typically cost (25th to 75th percentile); null without enough of them. */
  typicalRange: { low: number; high: number } | null;
  /** Listed price vs the median, in % (−80 = 80 % below); null without a median. */
  deviationPercentage: number | null;
  /** Change from the previous price, in %; null for a new listing or an unchanged price. */
  priceChangePercentage: number | null;
  previousPrice: number | null;
  /** 0-1: how reliable the comparison is (how similar and how many the comparable products are). */
  confidence: number;
  /** One sentence to show the seller. */
  message: string;
  reasons: string[];
  /** The listing will be held or flagged unless the seller explains the price (shown as an explanation box). */
  explanationRecommended: boolean;
}

/** Admins also see how the comparison was made. */
export interface PriceAnalysisDetails {
  comparisonLevel: PriceComparisonLevel;
  comparableCount: number;
  condition: ProductCondition;
  specs: string[];
  /** On a log scale, as used for the outlier tests. */
  robustZ: number | null;
  outsideIqr: boolean;
  extremeOutlier: boolean;
  priceChangesLast24h: number;
  promotion: boolean;
}

/** POST /price-anomaly/analyze: a proposed price, analysed on the server. */
export interface PriceAnalyzeRequest {
  title: string;
  category: string;
  brand?: string;
  brandId?: string | null;
  price: number;
  oldPrice?: number | null;
  highlights?: string[];
  /** The listing being edited (the seller's own): its price history and previous price are used. */
  productId?: string;
}
export type PriceAnalyzeResponse = ApiOk<{ analysis: PriceAnalysis; details?: PriceAnalysisDetails }>;

export interface PriceAnomalyNote {
  text: string;
  by: string | null;
  byName: string;
  at: IsoDate;
}

export interface PriceAnomalyItem {
  id: string;
  productId: string;
  productTitle: string;
  productSlug: string | null;
  image: string;
  category: string;
  sellerId: string | null;
  sellerName: string;
  listedPrice: number;
  referenceMedianPrice: number | null;
  typicalRange: { low: number; high: number } | null;
  deviationPercentage: number | null;
  priceChangePercentage: number | null;
  previousPrice: number | null;
  riskScore: number;
  riskLevel: PriceRiskLevel;
  anomalyType: PriceAnomalyType;
  confidence: number;
  reasons: string[];
  reviewStatus: PriceReviewStatus;
  /** Where the listing stands in moderation (approved, pending_review…); null if it was never checked. */
  listingStatus: string | null;
  sellerExplanation: string;
  detectionCount: number;
  flaggedAt: IsoDate;
  lastDetectedAt: IsoDate;
}

export interface PriceAnomalyQuery {
  riskLevel?: PriceRiskLevel;
  /** open: pending, flagged and clarification requested. */
  status?: 'open' | 'all' | PriceReviewStatus;
  category?: string;
  /** A seller's id, or part of their shop or name. */
  seller?: string;
  from?: string;
  to?: string;
  sort?: 'risk' | 'deviation' | 'recent';
  page?: number;
  limit?: number;
}

export interface PriceAnomalyStats {
  totalFlagged: number;
  open: number;
  highRisk: number;
  criticalRisk: number;
  pendingReview: number;
  flagged: number;
  clarificationRequested: number;
  approved: number;
  rejected: number;
  falsePositive: number;
  resolved: number;
  topCategories: { category: string; name: string; count: number }[];
}

/** GET /admin/price-anomaly */
export type PriceAnomalyListResponse = PaginatedResponse<'items', PriceAnomalyItem> & { stats: PriceAnomalyStats };

export interface PriceHistoryEntry {
  id: string;
  previousPrice: number;
  newPrice: number;
  changePercentage: number;
  changedBy: 'seller' | 'admin';
  at: IsoDate;
}
/** GET /products/:id/price-history (the seller's own products, and admins) */
export type PriceHistoryResponse = PaginatedResponse<'history', PriceHistoryEntry>;

/** GET /admin/price-anomaly/:id */
export type PriceAnomalyDetailResponse = ApiOk<{
  item: PriceAnomalyItem;
  details: PriceAnalysisDetails | null;
  notes: PriceAnomalyNote[];
  adminReview: { decision: PriceReviewAction; reason: string; reviewedBy: string | null; reviewerName: string; reviewedAt: IsoDate } | null;
  history: PriceHistoryEntry[];
  /** The listing has moderation findings besides its price (approving the price then doesn't publish it). */
  otherFindings: number;
}>;

/** PATCH /admin/price-anomaly/:id/review */
export interface PriceReviewRequest {
  action: PriceReviewAction;
  /** Required for reject and request_clarification (the seller reads it); the note's text for "note". */
  reason?: string;
}
export type PriceReviewResponse = ApiOk<{ item: PriceAnomalyItem; message: string }>;
