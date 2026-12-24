// Legal pages, their versions, who accepted them, and the business details they quote (docs/LEGAL_PAGES.md).
import type { ApiOk, IsoDate } from './common.ts';

/** `published` pages may also have newer, unpublished edits: `hasDraftChanges`. */
export type LegalPageStatus = 'draft' | 'published' | 'archived';

/** Who agrees to a policy when they sign up. null: for information only. */
export type PolicyAudience = 'everyone' | 'sellers' | null;

/** Where the acceptance was given. */
export type AcceptanceContext = 'registration' | 'policy_update';

/** One policy version somebody agrees to. */
export interface PolicyVersionRef {
  slug: string;
  version: number;
}

/** A published page in a list. */
export interface LegalPageSummary {
  slug: string;
  /** On the website: "/privacy-policy", or "/legal/<slug>" for the pages an admin added. */
  path: string;
  title: string;
  description: string;
  version: number;
  publishedAt: IsoDate;
  acceptedBy: PolicyAudience;
}

/** A published page, whole. `content` is plain text: "## " headings, "- " lists, **bold** and [links](/path). Never HTML. */
export interface LegalPage extends LegalPageSummary {
  content: string;
  seoTitle: string;
  seoDescription: string;
}

/** GET /legal-pages */
export type LegalPageListResponse = ApiOk<{ pages: LegalPageSummary[] }>;
/** GET /legal-pages/:slug */
export type LegalPageResponse = ApiOk<{ page: LegalPage }>;

/** GET /legal-pages/pending-acceptance: what the signed-in user still has to agree to. */
export type PendingAcceptanceResponse = ApiOk<{ policies: (LegalPageSummary & { previouslyAccepted: boolean; changeNote: string })[] }>;

/** POST /legal-pages/:slug/accept */
export interface AcceptPolicyRequest {
  version: number;
  context?: AcceptanceContext;
}
export type AcceptPolicyResponse = ApiOk<{ acceptance: PolicyVersionRef & { acceptedAt: IsoDate } }>;

// ---------- Admin ----------

/** A business decision or detail a page quotes that nobody has filled in. The page uses neutral wording until then. */
export interface MissingDetail {
  token: string;
  label: string;
  /** What the page says meanwhile. */
  fallback: string;
}

export interface LegalPageToken {
  token: string;
  label: string;
  /** app: read from the shop's own settings and code. business: from the business details form. */
  source: 'app' | 'business';
  value: string;
  missing: boolean;
}

export interface AdminLegalPageSummary {
  id: string;
  slug: string;
  path: string;
  title: string;
  status: LegalPageStatus;
  /** 0: never published. */
  version: number;
  publishedAt: IsoDate | null;
  /** Saved edits that visitors don't see yet. */
  hasDraftChanges: boolean;
  /** Something the published text quotes (a fee, the return window, a business detail) has changed since. */
  factsChanged: boolean;
  /** One of the six pages every shop has: can't be deleted. */
  system: boolean;
  acceptedBy: PolicyAudience;
  missing: MissingDetail[];
  updatedAt: IsoDate;
  updatedBy: { id: string; name: string } | null;
}

export interface AdminLegalPage extends AdminLegalPageSummary {
  description: string;
  content: string;
  seoTitle: string;
  seoDescription: string;
  /** Goes up with every saved change. Sent back when saving, so two admins don't overwrite each other. */
  revision: number;
}

export type AdminLegalPageListResponse = ApiOk<{ pages: AdminLegalPageSummary[]; tokens: LegalPageToken[] }>;
export type AdminLegalPageResponse = ApiOk<{ page: AdminLegalPage }>;

export interface SaveLegalPageRequest {
  /** Only for a new page: the six standard ones keep their address. */
  slug?: string;
  title: string;
  description?: string;
  content: string;
  seoTitle?: string;
  seoDescription?: string;
}

/** PATCH /admin/legal-pages/:id */
export type UpdateLegalPageRequest = Partial<Omit<SaveLegalPageRequest, 'slug'>> & { revision: number };

/** POST /admin/legal-pages/:id/publish */
export interface PublishLegalPageRequest {
  /** The draft that was reviewed. Refused when somebody changed it since. */
  revision: number;
  /** The admin has read the page and takes responsibility for it. */
  reviewed: true;
  /** For the version history, and shown to users who are asked to agree again. */
  changeNote?: string;
  /** Policies people agree to: ask everybody who agreed to an earlier version again. */
  requiresAcceptance?: boolean;
}

/** POST /admin/legal-pages/preview */
export interface PreviewLegalPageRequest {
  title: string;
  description?: string;
  content: string;
}
export type PreviewLegalPageResponse = ApiOk<{ preview: { title: string; description: string; content: string; missing: MissingDetail[] } }>;

export interface LegalPageVersionSummary {
  version: number;
  title: string;
  changeNote: string;
  requiresAcceptance: boolean;
  publishedAt: IsoDate;
  publishedBy: { id: string; name: string } | null;
  /** How many accounts agreed to exactly this version. */
  acceptances: number;
}
/** GET /admin/legal-pages/:id/versions */
export type LegalPageVersionsResponse = ApiOk<{ versions: LegalPageVersionSummary[] }>;
/** GET /admin/legal-pages/:id/versions/:version. `content` is the text visitors saw. */
export type LegalPageVersionResponse = ApiOk<{ version: LegalPageVersionSummary & { description: string; content: string; seoTitle: string; seoDescription: string } }>;

// ---------- Business details ----------

/** What visitors may see of them: contact details and social profiles. '' when not filled in. */
export interface PublicBusinessInfo {
  contactEmail: string;
  contactPhone: string;
  contactAddress: string;
  supportHours: string;
  facebookUrl: string;
  instagramUrl: string;
  youtubeUrl: string;
  xUrl: string;
}

/** Decisions and details only the owner can give. Everything is optional; nothing is made up for an empty one. */
export interface BusinessInfo extends PublicBusinessInfo {
  /** Registered name and number, as the owner wants them shown. */
  businessIdentity: string;
  privacyEmail: string;
  governingLaw: string;
  returnShipping: string;
  nonReturnableItems: string;
  refundTiming: string;
  sellerPayoutTerms: string;
  prohibitedProducts: string;
}

/** GET /business-info */
export type PublicBusinessInfoResponse = ApiOk<{ info: PublicBusinessInfo }>;
/** GET and PUT /admin/business-info */
export type BusinessInfoResponse = ApiOk<{ info: BusinessInfo; updatedAt: IsoDate | null; updatedBy: { id: string; name: string } | null }>;
