// The settings of the SEO functions on the live site (docs/SEO.md).
import { apiOrigin } from '../api-version.mjs';
import { seoSite } from './config.mjs';
import { apiReader } from './server.mjs';

/** The address the visitor asked for: a function may be handed only the path. */
const originOf = (request) => {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  return host ? `${request.headers.get('x-forwarded-proto') ?? 'https'}://${host}` : new URL(request.url, 'http://localhost').origin;
};

export const requestInfo = (request) => {
  const origin = originOf(request);
  const apiUrl = apiOrigin(process.env.VITE_API_URL);
  // Without VITE_SITE_URL: the project's production domain, so a preview deployment never names itself as the original.
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return {
    origin,
    params: new URL(request.url, origin).searchParams,
    site: seoSite(process.env, production ? `https://${production}` : origin, apiUrl),
    ask: apiReader(apiUrl),
    production: !process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'production',
  };
};
