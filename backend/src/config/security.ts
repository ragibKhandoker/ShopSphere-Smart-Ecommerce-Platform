import type { HelmetOptions } from 'helmet';
import { isProduction } from './authConfig.ts';

// The security headers of every API response (Helmet; docs/SECURITY.md).
//
// The API answers with JSON and pictures only: no page of the shop comes from here (the frontend is on
// Vercel, with its own headers in frontend/vercel.json). So the API's Content-Security-Policy can forbid
// everything: a response that a browser opens as a page by mistake can't run scripts, load anything or be framed.
//
// ENABLE_HSTS: Strict-Transport-Security tells browsers to use only HTTPS for this host. On in production
//   (where Render serves HTTPS), off elsewhere, so http://localhost keeps working. "true" / "false" overrides.
// HSTS_MAX_AGE: seconds the browser remembers it (default 15552000 = 180 days).
// CSP_REPORT_URI: optional address that collects reports of what the policy blocked.

const hstsEnabled = () => (process.env.ENABLE_HSTS ? process.env.ENABLE_HSTS === 'true' : isProduction());

const hstsMaxAge = () => {
  const n = Number(process.env.HSTS_MAX_AGE);
  return Number.isInteger(n) && n > 0 ? n : 15_552_000;
};

export const helmetOptions = (): HelmetOptions => {
  const report = process.env.CSP_REPORT_URI?.trim();
  return {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        ...(report && { reportUri: [report] }),
      },
    },
    // Product and profile photos under /api are shown by the frontend on another site.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    xFrameOptions: { action: 'deny' },
    strictTransportSecurity: hstsEnabled() ? { maxAge: hstsMaxAge(), includeSubDomains: true, preload: false } : false,
    // X-Content-Type-Options: nosniff, X-DNS-Prefetch-Control, X-Download-Options, X-Permitted-Cross-Domain-Policies
    // and Origin-Agent-Cluster keep Helmet's defaults; X-Powered-By is removed.
  };
};
