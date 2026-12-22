import type { ApiIndexResponse, ApiVersionResponse, HealthResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import mongoose from 'mongoose';
import {
  API_BASE,
  API_PREFIX,
  API_VERSIONS,
  apiPrefix,
  CURRENT_API_VERSION,
  isSupportedVersion,
  legacyApiConfig,
  VERSION_INFO,
} from '../config/apiVersion.ts';
import type { Reply } from '../utils/apiResponse.ts';

// The API's own facts (docs/API_VERSIONING.md):
//   GET /api                         the front door: name, current version, where it lives
//   GET /api/v1, GET /api/v1/version  the versions this server answers, and whether the old paths still work
//   GET /api/health, /api/v1/health   for the host's health check: is the database connected

const ENVIRONMENTS = ['production', 'development', 'test'] as const;

/** Only the three names, never the raw NODE_ENV: anything else reads as development. */
const environment = () => ENVIRONMENTS.find((e) => e === process.env.NODE_ENV) ?? 'development';

const day = (iso: string | undefined) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

// GET /api
export const apiIndex = (_req: Request, res: Reply<ApiIndexResponse>) => {
  res.json({ name: 'ShopSphere API', status: 'ok', currentVersion: CURRENT_API_VERSION, basePath: API_PREFIX, versions: [...API_VERSIONS] });
};

// GET /api/v1/version   (and GET /api/v1)
export const apiVersion = (req: Request, res: Reply<ApiVersionResponse>) => {
  // The version this request came in on: "/api/v1/version" -> v1. The old unversioned paths are the current version.
  const segment = req.baseUrl.slice(API_BASE.length + 1).split('/')[0] ?? '';
  const requested = isSupportedVersion(segment) ? segment : CURRENT_API_VERSION;
  const legacy = legacyApiConfig();
  res.json({
    success: true,
    data: {
      currentVersion: CURRENT_API_VERSION,
      requestedVersion: requested,
      status: VERSION_INFO[requested].status,
      environment: environment(),
      supportedVersions: API_VERSIONS.map((version) => ({
        version,
        status: VERSION_INFO[version].status,
        basePath: apiPrefix(version),
        releasedAt: day(VERSION_INFO[version].releasedAt)!,
        sunsetAt: day(VERSION_INFO[version].sunsetAt),
      })),
      legacy: { enabled: legacy.enabled, basePath: API_BASE, successorVersion: CURRENT_API_VERSION, sunsetAt: legacy.sunset },
    },
  });
};

// GET /api/health, GET /api/v1/health
export const apiHealth = (_req: Request, res: Reply<HealthResponse>) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({ status: connected ? 'ok' : 'error', database: connected ? 'connected' : 'disconnected' });
};
