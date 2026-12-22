import type { HelmetOptions } from 'helmet';
import { API_PREFIX } from './apiVersion.ts';
import { isProduction } from './authConfig.ts';

// The security headers of every API response (middleware/securityHeaders.ts, docs/SECURITY_HEADERS.md).
//
// The API answers with JSON and pictures only, and one plain page for social networks' robots that loads nothing
// (views/pages/productLinkPreview.ts): no page of the shop comes from here (the frontend is on
// Vercel, with its own headers in frontend/vercel.json, made by frontend/security-headers.mjs). So the API's
// Content-Security-Policy forbids everything: a response that a browser opens as a page by mistake can't run
// scripts, load anything or be framed. It is always enforced: there is nothing it could break.
//
// ENABLE_HSTS              Strict-Transport-Security. On in production, off elsewhere; "true" / "false" overrides.
//                          Only ever sent on HTTPS requests (req.secure, which follows TRUST_PROXY).
// HSTS_MAX_AGE             seconds browsers remember it (default 31536000 = 1 year)
// HSTS_INCLUDE_SUBDOMAINS  "false" leaves subdomains of the API's host out (default true)
// HSTS_PRELOAD             "true" asks to be in browsers' preload list: only for a domain you own, on purpose,
//                          and only together with includeSubDomains and a max-age of a year or more
// CSP_REPORT_URI           where browsers send reports of what a policy blocked (default: this API's own
//                          /api/v1/security/csp-report). "off" sends none.

/** The endpoint of routes/securityRoutes.ts. */
export const CSP_REPORT_PATH = `${API_PREFIX}/security/csp-report`;

const YEAR = 31_536_000;

const flag = (name: string, fallback: boolean) => {
  const v = process.env[name]?.trim().toLowerCase();
  return v === 'true' ? true : v === 'false' ? false : fallback;
};

export const hstsConfig = () => {
  const n = Number(process.env.HSTS_MAX_AGE);
  const maxAge = Number.isInteger(n) && n > 0 ? n : YEAR;
  const includeSubDomains = flag('HSTS_INCLUDE_SUBDOMAINS', true);
  return {
    enabled: flag('ENABLE_HSTS', isProduction()),
    maxAge,
    includeSubDomains,
    // The preload list refuses anything less, so asking without them would only mislead.
    preload: flag('HSTS_PRELOAD', false) && includeSubDomains && maxAge >= YEAR,
  };
};

export const hstsHeader = () => {
  const { maxAge, includeSubDomains, preload } = hstsConfig();
  return [`max-age=${maxAge}`, includeSubDomains && 'includeSubDomains', preload && 'preload'].filter(Boolean).join('; ');
};

/** Where the API's own policy reports to. null when CSP_REPORT_URI=off. */
export const cspReportUri = () => {
  const value = process.env.CSP_REPORT_URI?.trim();
  if (value?.toLowerCase() === 'off') return null;
  return value || CSP_REPORT_PATH;
};

/**
 * Browser features no API response ever needs. Sent with every response; the frontend sends its own
 * (frontend/security-headers.mjs), with the same list.
 */
export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'autoplay=()',
  'browsing-topics=()',
  'camera=()',
  'display-capture=()',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'midi=()',
  'payment=()',
  'usb=()',
  'xr-spatial-tracking=()',
].join(', ');

export const helmetOptions = (): HelmetOptions => {
  const report = cspReportUri();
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
    // Nothing on another site may embed an API response (<img>, <script>, …), except the photos: their two
    // routes say cross-origin themselves (routes/uploadRoutes.ts, userController.getProfilePhoto). Calls with
    // fetch use CORS (config/cors.ts), which this header doesn't affect.
    crossOriginResourcePolicy: { policy: 'same-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    // Stricter than the frontend's strict-origin-when-cross-origin: an API response never links anywhere.
    referrerPolicy: { policy: 'no-referrer' },
    xFrameOptions: { action: 'deny' },
    // Sent by middleware/securityHeaders.ts instead, on HTTPS requests only.
    strictTransportSecurity: false,
    // Cross-Origin-Embedder-Policy stays off: nothing here needs cross-origin isolation.
    crossOriginEmbedderPolicy: false,
    // X-Content-Type-Options: nosniff, X-DNS-Prefetch-Control, X-Download-Options, X-Permitted-Cross-Domain-Policies
    // and Origin-Agent-Cluster keep Helmet's defaults; X-Powered-By is removed.
  };
};
