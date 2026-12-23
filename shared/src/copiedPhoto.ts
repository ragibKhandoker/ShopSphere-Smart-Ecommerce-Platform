// Copied-photo detection (docs/COPIED_PHOTOS.md): image hashes of every product photo, matches between photos of
// different listings, and what admins decide about them.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

/** How sure a match is. exact: the same file (SHA-256). high / potential: perceptual hashes (pHash, dHash, crops). */
export type PhotoMatchLevel = 'exact' | 'high' | 'potential';
/** Which hash found it. */
export type PhotoMatchMethod = 'sha256' | 'phash' | 'dhash' | 'crop';
/** Whose photo it matched: the same seller's other listing, another seller's, or one of ShopSphere's own products. */
export type PhotoMatchRelation = 'own' | 'other_seller' | 'store';
/**
 * open: not looked at yet. authorized: a legitimate shared photo (e.g. the manufacturer's). false_positive: the photos
 * aren't the same. flagged: suspicious, kept for follow-up. confirmed: unauthorized reuse (the listing was rejected).
 */
export type PhotoMatchStatus = 'open' | 'authorized' | 'false_positive' | 'flagged' | 'confirmed';

export interface PhotoMatchSide {
  productId: string | null;
  productTitle: string;
  imageUrl: string;
  sellerId: string | null;
  /** Shop name, or "ShopSphere" for the store's own products. Admins only. */
  sellerName: string;
  /** The product no longer exists. */
  deleted: boolean;
}

export interface CopiedPhotoMatch {
  id: string;
  /** The listing that was checked, and its photo. */
  listing: PhotoMatchSide;
  /** The existing photo it matched. */
  matched: PhotoMatchSide;
  level: PhotoMatchLevel;
  method: PhotoMatchMethod;
  matchedBy: PhotoMatchMethod[];
  relation: PhotoMatchRelation;
  /** 0-100, from the hash distances (100 = the same file). */
  similarityScore: number;
  /** Bits that differ (of 64 for the default hash size); null when not compared (an exact SHA-256 match is 0). */
  phashDistance: number | null;
  dhashDistance: number | null;
  status: PhotoMatchStatus;
  /** Where the listing stands in moderation. */
  listingStatus: string | null;
  note: string;
  reviewedBy: string | null;
  reviewedAt: IsoDate | null;
  detectedAt: IsoDate;
}

export interface CopiedPhotoQuery {
  status?: 'all' | PhotoMatchStatus;
  level?: PhotoMatchLevel;
  relation?: PhotoMatchRelation;
  productId?: string;
  page?: number;
  limit?: number;
}

/** GET /admin/moderation/copied-images */
export type CopiedPhotoListResponse = PaginatedResponse<'matches', CopiedPhotoMatch> & {
  counts: Record<'all' | PhotoMatchStatus, number>;
};
/** GET /admin/moderation/copied-images/:id */
export type CopiedPhotoDetailResponse = ApiOk<{
  match: CopiedPhotoMatch;
  /** Other matches of the same listing. */
  others: CopiedPhotoMatch[];
  /** The listing has other moderation findings besides its photos (approving the photo then doesn't approve it). */
  otherFindings: number;
}>;

/** approve: a legitimate shared photo. reject: unauthorized reuse (reason required). */
export type CopiedPhotoDecision = 'approve' | 'reject' | 'false-positive' | 'flag' | 'whitelist';
export interface CopiedPhotoDecisionRequest {
  reason?: string;
  /** approve / false-positive: also approve the listing when nothing else holds it (default true). */
  approveListing?: boolean;
}
export type CopiedPhotoDecisionResponse = ApiOk<{ match: CopiedPhotoMatch; listingStatus: string | null; message: string }>;

// ---------- Checking a photo before using it ----------

export type PhotoDetectionType = 'NONE' | 'EXACT_MATCH' | 'PERCEPTUAL_MATCH' | 'CROP_MATCH';
export type PhotoSimilarityLevel = 'NONE' | 'EXACT' | 'HIGH' | 'POTENTIAL';

export interface PhotoCheckMatch {
  relation: PhotoMatchRelation;
  level: PhotoMatchLevel;
  similarityScore: number;
  hammingDistance: number | null;
  dHashDistance: number | null;
  matchedBy: PhotoMatchMethod[];
  /** Only for the seller's own listings, and for admins. */
  productId?: string;
  productTitle?: string;
  /** Admins only. */
  sellerId?: string | null;
  imageUrl?: string;
}

/** POST /products/images/check-duplicates body: a photo link, and the listing being edited (left out of the matches). */
export interface PhotoCheckRequest {
  imageUrl: string;
  productId?: string;
}
/** POST /products/images/check-duplicates: a photo link (JSON { imageUrl }) or, for admins, one uploaded file. */
export type PhotoCheckResponse = ApiOk<{
  duplicateDetected: boolean;
  detectionType: PhotoDetectionType;
  similarityLevel: PhotoSimilarityLevel;
  /** What to tell the person, e.g. "An identical image already exists in your product listings." */
  message: string;
  matches: PhotoCheckMatch[];
  /** The photo has too little detail (e.g. a plain colour) to compare by appearance; only exact copies are found. */
  lowDetail: boolean;
}>;

// ---------- Maintenance ----------

export type HashReprocessScope = 'missing' | 'outdated' | 'failed' | 'all';

export interface ImageHashStats {
  enabled: boolean;
  version: number;
  /** Photos of products (one per product photo). */
  totalImages: number;
  hashed: number;
  /** Hashed with an older algorithm version. */
  outdated: number;
  pending: number;
  failed: number;
  missing: number;
  lowDetail: number;
  whitelisted: number;
  openMatches: number;
  maintenance: {
    status: 'idle' | 'running';
    scope: HashReprocessScope | null;
    startedAt: IsoDate | null;
    finishedAt: IsoDate | null;
    queued: number;
  };
  /** The latest failures (no internal details). */
  recentFailures: { productId: string | null; imageUrl: string; error: string; at: IsoDate }[];
}
export type ImageHashStatsResponse = ApiOk<{ stats: ImageHashStats }>;
export interface HashReprocessRequest {
  scope: HashReprocessScope;
}
export type HashReprocessResponse = ApiOk<{ queued: number; removed: number; message: string }>;
