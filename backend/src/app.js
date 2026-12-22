import cors from 'cors';
import express from 'express';
import morgan from 'morgan';
import { API_BASE } from './config/apiVersion.ts';
import { corsOptions } from './config/cors.ts';
import { errorHandler, notFound } from './middleware/errorMiddleware.ts';
import { generalApiLimiter } from './middleware/rateLimitMiddleware.ts';
import { maintenanceGuard } from './middleware/maintenanceModeMiddleware.ts';
import { requestId } from './middleware/requestIdMiddleware.ts';
import { rejectUnsafeInput } from './middleware/sanitizeMiddleware.ts';
import { securityHeaders } from './middleware/securityHeaders.ts';
import apiRoutes from './routes/index.ts';

const app = express();

// Behind a proxy (Render, etc.) the visitor's IP is in X-Forwarded-For: trust one hop so the
// rate limits see real IPs. TRUST_PROXY overrides (number of proxy hops; 0 = none).
const trustProxy = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : '0');
app.set('trust proxy', Number(trustProxy) || false);

// The order matters (docs/SECURITY.md):
//   1. security headers on every response, errors and 429s included (middleware/securityHeaders.ts);
//   2. CORS with credentials (the refresh-token cookie) for the frontend origin(s) in CLIENT_URL only (config/cors.ts);
//   3. the general rate limit, before any body is read, so a flood costs little;
//   4. JSON bodies up to JSON_BODY_LIMIT (default 100kb); bad JSON and bigger bodies get 400 / 413 (errorMiddleware).
//      Only JSON is read: form posts from other sites find no body. Files go through multer (uploadMiddleware);
//   5. no MongoDB operators, prototype keys or NUL characters anywhere in the request (sanitizeMiddleware.ts).
// Each route then checks its own fields with Zod (validateMiddleware.ts) and its own stricter limit.
app.disable('x-powered-by');
// An id on every response (X-Request-Id), also on error reports (docs/MONITORING.md).
app.use(requestId);
app.use(securityHeaders());
app.use(cors(corsOptions));
if (!['production', 'test'].includes(process.env.NODE_ENV)) app.use(morgan('dev'));
app.use(API_BASE, generalApiLimiter);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '100kb', strict: true }));
app.use(rejectUnsafeInput);
// During a database restore, changes are refused (503 MAINTENANCE_MODE); reading goes on (docs/DATABASE_MAINTENANCE.md).
app.use(API_BASE, maintenanceGuard);

// Every API path, by version (routes/index.ts, docs/API_VERSIONING.md): /api/v1/... is version 1; the old
// unversioned /api/v1/... paths answer with the same routers while API_LEGACY_ROUTES allows; saved picture URLs
// (/api/uploads/products, /api/users/:id/photo) always answer; any other version gets 404 UNSUPPORTED_API_VERSION.
app.use(API_BASE, apiRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
