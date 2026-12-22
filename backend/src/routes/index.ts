import express, { type Router } from 'express';
import { API_VERSIONS, CURRENT_API_VERSION, type ApiVersion } from '../config/apiVersion.ts';
import { apiHealth, apiIndex } from '../controllers/apiVersionController.ts';
import { legacyRoutes, rejectUnsupportedVersion, tagVersion } from '../middleware/apiVersionMiddleware.ts';
import assetRoutes from './assetRoutes.ts';
import v1Routes from './v1/index.ts';

// Everything under /api (docs/API_VERSIONING.md), mounted once by app.js after the security middleware, the
// general rate limit, the body parser and the input sanitiser, so every path below goes through all of them.
//
//   GET /api, GET /api/health        unversioned: the front door and the host's health check
//   /api/uploads/products, /api/users/:id/photo   saved picture URLs, unversioned and permanent (assetRoutes.ts)
//   /api/v1/...                       version 1
//   /api/v2/... (any other version)   404 UNSUPPORTED_API_VERSION
//   /api/...                          the old unversioned paths: version 1 again, deprecated (API_LEGACY_ROUTES)

/** Each version's router. A new version is one more line here (and in config/apiVersion.ts). */
export const VERSION_ROUTERS: Record<ApiVersion, Router> = {
  v1: v1Routes,
};

const api = express.Router();

api.get('/', apiIndex);
api.get('/health', apiHealth);
api.use(assetRoutes);
for (const version of API_VERSIONS) api.use(`/${version}`, tagVersion(version), VERSION_ROUTERS[version]);
api.use(rejectUnsupportedVersion);
api.use(legacyRoutes(VERSION_ROUTERS[CURRENT_API_VERSION]));

export default api;
