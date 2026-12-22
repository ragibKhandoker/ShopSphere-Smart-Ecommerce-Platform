// Cookie and storage consent (docs/COOKIE_CONSENT.md). A record is anonymous: a random id made by the
// visitor's browser, the four choices, the policy version and when. No account, IP address or device data.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

/** necessary is always on; the other three are the visitor's choice. */
export type ConsentCategory = 'necessary' | 'functional' | 'analytics' | 'marketing';
export type OptionalConsentCategory = Exclude<ConsentCategory, 'necessary'>;

/** Worked out from the choices: everything on, everything off, or a mix. */
export type ConsentStatus = 'accepted_all' | 'rejected_optional' | 'customized';

export type ConsentChoices = Record<OptionalConsentCategory, boolean>;

/** POST /api/v1/consent: saves this browser's decision (creates the record, or updates it). */
export interface SaveConsentRequest extends ConsentChoices {
  /** Random UUID v4 made by the browser and kept in its consent cookie. */
  consentId: string;
  /** The cookie policy version the visitor saw, e.g. "2026-12". */
  version: string;
}

export interface ConsentRecord extends ConsentChoices {
  consentId: string;
  necessary: true;
  status: ConsentStatus;
  version: string;
  /** When this decision was made. */
  consentedAt: IsoDate;
  /** First decision of this browser. */
  createdAt: IsoDate;
}
export type ConsentResponse = ApiOk<{ consent: ConsentRecord }>;

// ---------- Admin ----------

/** GET /api/v1/admin/consent */
export interface AdminConsentQuery {
  /** The start of a consent id (4+ characters). */
  search?: string;
  status?: 'all' | ConsentStatus;
  version?: string;
  /** Only records with this category on… */
  granted?: OptionalConsentCategory;
  /** …or off. */
  denied?: OptionalConsentCategory;
  sortBy?: 'consentedAt' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

/** One row. The id is cut short: enough to tell records apart, not enough to change someone's choice. */
export interface AdminConsentRecord extends ConsentChoices {
  idPrefix: string;
  status: ConsentStatus;
  version: string;
  consentedAt: IsoDate;
  createdAt: IsoDate;
  /** How many times this browser changed its decision. */
  changes: number;
}
export type AdminConsentListResponse = PaginatedResponse<'records', AdminConsentRecord>;

export interface ConsentStats {
  total: number;
  acceptedAll: number;
  rejectedOptional: number;
  customized: number;
  functionalEnabled: number;
  analyticsEnabled: number;
  marketingEnabled: number;
  /** Newest version first. */
  byVersion: { version: string; count: number }[];
}
export type ConsentStatsResponse = ApiOk<{ stats: ConsentStats }>;
