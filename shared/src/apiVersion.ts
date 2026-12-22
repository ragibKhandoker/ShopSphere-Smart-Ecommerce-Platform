import type { IsoDate } from './common.ts';

// API versions (docs/API_VERSIONING.md): GET /api/v1/version and GET /api.

export type ApiVersionStatus = 'active' | 'deprecated';

export interface ApiVersionSummary {
  version: string;
  status: ApiVersionStatus;
  /** "/api/v1". */
  basePath: string;
  releasedAt: IsoDate;
  /** When a deprecated version stops answering, once decided. */
  sunsetAt: IsoDate | null;
}

export interface ApiVersionInfo {
  /** The version new clients should use. */
  currentVersion: string;
  /** The version that answered this request. */
  requestedVersion: string;
  status: ApiVersionStatus;
  /** Only production, development or test: never other configuration. */
  environment: 'production' | 'development' | 'test';
  supportedVersions: ApiVersionSummary[];
  /** The unversioned /api/... paths of before versioning: the current version, deprecated. */
  legacy: { enabled: boolean; basePath: string; successorVersion: string; sunsetAt: IsoDate | null };
}

/** GET /api/v1/version */
export interface ApiVersionResponse {
  success: true;
  data: ApiVersionInfo;
}

/** GET /api: the API's front door, unversioned. */
export interface ApiIndexResponse {
  name: string;
  status: 'ok';
  currentVersion: string;
  /** "/api/v1". */
  basePath: string;
  versions: string[];
}

/** GET /api/health and /api/v1/health */
export interface HealthResponse {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}
