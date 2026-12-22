// API versions (docs/API_VERSIONING.md): the one place that names them. Routes, cookies, report URLs and the
// version endpoint all build their paths from here; nothing else writes "/api/v1" by hand.
//
//   /api/v1/...   version 1, the current one
//   /api/...      the same version 1 under its old, unversioned paths (deprecated; API_LEGACY_ROUTES=off turns them off)
//   /api/v2/...   refused with 404 UNSUPPORTED_API_VERSION until a version 2 exists
//
// Adding a version: add it to API_VERSIONS and VERSION_INFO, give it a router (routes/v2/index.ts, reusing the
// routers that didn't change) and list that router in routes/versions.ts.

export const API_BASE = '/api';

export const API_VERSIONS = ['v1'] as const;
export type ApiVersion = (typeof API_VERSIONS)[number];

export const CURRENT_API_VERSION: ApiVersion = 'v1';

/** "/api/v1". */
export const apiPrefix = (version: ApiVersion = CURRENT_API_VERSION) => `${API_BASE}/${version}`;
export const API_PREFIX = apiPrefix();

export type VersionStatus = 'active' | 'deprecated';

/** sunsetAt: when a deprecated version stops answering (ISO date), once it is decided. */
export const VERSION_INFO: Record<ApiVersion, { status: VersionStatus; releasedAt: string; sunsetAt?: string }> = {
  v1: { status: 'active', releasedAt: '2026-12-22' },
};

/** A path segment that names a version, supported or not: v1, v2, v99. */
export const VERSION_SEGMENT = /^v\d{1,4}$/i;

export const isSupportedVersion = (segment: string): segment is ApiVersion =>
  (API_VERSIONS as readonly string[]).includes(segment.toLowerCase());

/**
 * The unversioned /api/... paths the API had before versioning, answered by the current version's routers.
 * Read on every request, so a changed environment (or a test) needs no restart of the app object.
 *
 *   API_LEGACY_ROUTES   "off" stops answering them (404 NOT_FOUND). Default: on.
 *   API_LEGACY_SUNSET   optional date (e.g. 2027-06-30) announced in their Sunset header.
 */
export const legacyApiConfig = () => {
  const sunsetRaw = process.env.API_LEGACY_SUNSET?.trim();
  const sunset = sunsetRaw ? new Date(sunsetRaw) : null;
  return {
    enabled: process.env.API_LEGACY_ROUTES?.trim().toLowerCase() !== 'off',
    sunset: sunset && !Number.isNaN(sunset.getTime()) ? sunset : null,
    /** The day the old paths were deprecated: the day v1 came out. */
    deprecatedAt: new Date(`${VERSION_INFO[CURRENT_API_VERSION].releasedAt}T00:00:00Z`),
  };
};
