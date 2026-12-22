import type { Request } from 'express';
import { isProduction } from './authConfig.ts';

// Which websites may call the API with the visitor's cookies (the refresh-token cookie).
//
// CLIENT_URL: the frontend origin(s), comma-separated, e.g.
//   "https://shopsphere.vercel.app,https://www.example.com"
// Only these origins get credentialed CORS. When CLIENT_URL is unset, any site may still read
// the public API (products, categories...) without cookies. Outside production the local
// frontends (http://localhost:<port>, http://127.0.0.1:<port>) are always trusted as well.

/** The subset of the `cors` package's options used here. */
interface CorsOptions {
  origin: boolean;
  credentials: boolean;
  exposedHeaders: string[];
}

/** Response headers a page on another origin may read: which API version answered, and whether it is deprecated. */
// X-Request-Id: the reference of a request, for matching a report to the logs (docs/MONITORING.md).
const EXPOSED = ['API-Version', 'Deprecation', 'Sunset', 'Link', 'X-Request-Id'];

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/;

const normalise = (origin: string) => origin.trim().replace(/\/+$/, '').toLowerCase();

export const configuredOrigins = () =>
  (process.env.CLIENT_URL || '').split(',').map(normalise).filter(Boolean);

/** True when the browser page at `origin` may send credentialed requests to the API. */
export const isTrustedOrigin = (origin: string) => {
  const o = normalise(origin);
  if (configuredOrigins().includes(o)) return true;
  // Development: the local frontend, whichever of localhost / 127.0.0.1 it is opened on.
  return !isProduction() && LOCAL_ORIGIN.test(o);
};

/** The request comes from a page on the API's own origin (e.g. through a dev proxy or a rewrite). */
export const isSameOrigin = (req: Request, origin: string) =>
  normalise(origin) === normalise(`${req.protocol}://${req.get('host') ?? ''}`);

/** Options for the `cors` middleware, decided per request. */
export const corsOptions = (req: Request, done: (err: Error | null, options?: CorsOptions) => void) => {
  const origin = req.get('origin');
  if (origin && isTrustedOrigin(origin)) return done(null, { origin: true, credentials: true, exposedHeaders: EXPOSED });
  // Untrusted origins: allowed to read without cookies only when no allow-list is configured
  // (the behaviour the API had before cookies existed).
  done(null, { origin: configuredOrigins().length === 0, credentials: false, exposedHeaders: EXPOSED });
};
