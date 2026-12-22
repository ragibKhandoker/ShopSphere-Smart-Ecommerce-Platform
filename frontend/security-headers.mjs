// The security headers of the shop's pages (docs/SECURITY_HEADERS.md). One source for:
//   - frontend/vercel.json, which Vercel serves them from: `npm run headers:write` writes them there, and the
//     build on Vercel warns when the file and this module disagree (`npm run headers:check`);
//   - `vite preview` (vite.config.js), so the production build can be tested locally with the real policy.
// Plain JavaScript; its only import is api-version.mjs, the same. Node and Vite both load it as it is.
//
// Settings, from the environment when the headers are written (never in the browser bundle: none starts
// with VITE_ except the API address, which the bundle has anyway):
//   VITE_API_URL      the API's origin, e.g. https://shopsphere-api.onrender.com. Only it may be connected
//                     to (https:// and wss://). Empty: the API is on this site (dev proxy, or a rewrite).
//   CSP_REPORT_ONLY   "true" (the default): roll-out mode. The strict policy is sent as
//                     Content-Security-Policy-Report-Only: browsers report what it would block and block
//                     nothing more, while the earlier, looser policy stays enforced. "false": the strict policy
//                     is enforced and the earlier one goes.
//   CSP_REPORT_URI    where reports go (report-uri). Not report-to: Chrome then ignores report-uri and queues the
//                     reports for the Reporting API, which didn't deliver them in testing; report-uri is sent at
//                     once by every browser. The API accepts both formats, so report-to can be added later.
//                     Default: <VITE_API_URL>/api/v1/security/csp-report (none without VITE_API_URL). "off": none.
//   VITE_SENTRY_DSN   error reporting (docs/MONITORING.md): its ingest origin, e.g. https://o123.ingest.sentry.io,
//                     may be connected to. Empty: nothing is added. The DSN is public by design (it can only send).
//
// No 'unsafe-inline', no 'unsafe-eval', no nonces: the shop has no inline script or style at all (the theme
// script before the first paint is public/theme-init.js, styles are files, React sets styles through the DOM,
// which CSP allows). The pages are static files on a CDN, so a per-request nonce couldn't be put in them anyway.
//
// The one exception is Google's sign-in button, whose script styles it inline. It is kept out of the shop's
// pages: it lives on public/google-signin.html, shown in a same-origin frame, which has its own policy
// (googleFramePolicy below). That page holds nothing but the button, so there is nothing on it to inject into.

import { API_PREFIX, apiOrigin } from './api-version.mjs';

/**
 * The origin the browser sends error reports to, from a Sentry DSN (https://<key>@o123.ingest.sentry.io/456):
 * only its scheme and host. Null without a DSN; a DSN that isn't a URL is an error, so a typo is caught when
 * the headers are written rather than silently blocking every report.
 */
export const sentryOrigin = (dsn) => {
  const value = (dsn || '').trim();
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error(`VITE_SENTRY_DSN must start with https:// (got ${url.protocol})`);
  return url.origin;
};

/** Google sign-in: its script, its styles, its iframe and its calls. Only on the frame page. */
const GOOGLE_SIGN_IN = 'https://accounts.google.com/gsi/';

/**
 * Push notifications (docs/PUSH_NOTIFICATIONS.md): Firebase's web SDK asks these two for the browser's push
 * token, only when the user turns push notifications on. Nothing else of Google's is loaded: the service
 * worker (public/firebase-messaging-sw.js) is the shop's own file and imports no script.
 */
const FIREBASE_PUSH = ['https://firebaseinstallations.googleapis.com', 'https://fcmregistrations.googleapis.com'];

/** The frame page for Google's button (public/google-signin.html). */
export const GOOGLE_FRAME_PATH = '/google-signin.html';

/** Every browser feature the shop doesn't use. Same list as the API's (backend/src/config/security.ts). */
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

/**
 * Before this policy, when the API's address wasn't known, any Render site could be connected to. Only used
 * when VITE_API_URL is empty at write time, and then reported as a warning.
 */
const ANY_RENDER_API = ['https://*.onrender.com', 'wss://*.onrender.com'];

/** "https://api.example.com/" -> { https: "https://api.example.com", ws: "wss://api.example.com" }. */
export const apiOrigins = (apiUrl) => {
  if (!apiUrl) return null;
  const url = new URL(apiUrl);
  if (!/^https?:$/.test(url.protocol)) throw new Error(`VITE_API_URL must start with http:// or https:// (got ${apiUrl})`);
  return { http: url.origin, ws: `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}` };
};

const join = (directives) =>
  Object.entries(directives)
    .filter(([, sources]) => sources)
    .map(([name, sources]) => (sources.length ? `${name} ${sources.join(' ')}` : name))
    .join('; ');

/**
 * The strict policy of the shop's pages. Every source is here for a reason:
 *   script-src      the app's own files only.
 *   style-src       the app's own CSS files and Google Fonts' stylesheet.
 *   img-src https:  admins add product photos by link from any https site (product form, "image link"),
 *                   and banners and avatars come from Unsplash, Cloudinary and Google. Pictures can't run
 *                   code; the only thing an image could do is be a beacon, and it can't read anything.
 *   img-src blob:   previews of photos picked for upload (URL.createObjectURL).
 *   connect-src     the API, over HTTPS and WSS (Socket.IO), Firebase's two push token endpoints, and the error
 *                   reporting ingest (Sentry) when VITE_SENTRY_DSN is set (docs/MONITORING.md).
 *   frame-src       the shop's own Google sign-in frame.
 *   worker-src      the shop's own service workers: push (public/firebase-messaging-sw.js) and the app's offline
 *                   shell (sw.js, built from pwa/sw.js; docs/PWA.md).
 *   manifest-src    the installable app's manifest (public/manifest.webmanifest).
 */
export const strictPolicy = ({ apiUrl = '', reportUri = null, upgrade = false, sentry = null } = {}) => {
  const api = apiOrigins(apiUrl);
  return join({
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'style-src': ["'self'", 'https://fonts.googleapis.com'],
    'font-src': ["'self'", 'https://fonts.gstatic.com'],
    'img-src': ["'self'", 'blob:', 'https:'],
    'connect-src': ["'self'", ...(api ? [api.http, api.ws] : ANY_RENDER_API), ...FIREBASE_PUSH, ...(sentry ? [sentry] : [])],
    'frame-src': ["'self'"],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'media-src': ["'none'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    ...(upgrade && { 'upgrade-insecure-requests': [] }),
    ...(reportUri && { 'report-uri': [reportUri] }),
  });
};

/**
 * The policy the shop was served with before the strict one: kept enforced during the Report-Only roll-out,
 * so switching to report-only never loosens what is blocked today. Its 'unsafe-inline' for styles is the
 * reason it is being replaced.
 */
export const previousPolicy = ({ apiUrl = '', sentry = null } = {}) => {
  const api = apiOrigins(apiUrl);
  return join({
    'default-src': ["'self'"],
    'script-src': ["'self'", `${GOOGLE_SIGN_IN}client`],
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', `${GOOGLE_SIGN_IN}style`],
    'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'connect-src': ["'self'", ...(api ? [api.http, api.ws] : ANY_RENDER_API), GOOGLE_SIGN_IN, ...FIREBASE_PUSH, ...(sentry ? [sentry] : [])],
    // 'self' added for the Google sign-in frame, which now holds Google's button.
    'frame-src': ["'self'", GOOGLE_SIGN_IN],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'object-src': ["'none'"],
  });
};

/**
 * The policy of the Google sign-in frame page, always enforced. 'unsafe-inline' for styles is the documented
 * exception (docs/SECURITY_HEADERS.md): Google's script sets its button's styles inline, and offers no way to
 * do it otherwise on a static page. It is limited to this page, which has no content of its own and nothing
 * from visitors or the API, and scripts stay strict: its own file and Google's script only.
 */
export const googleFramePolicy = ({ reportUri = null, upgrade = false } = {}) =>
  join({
    'default-src': ["'none'"],
    'script-src': ["'self'", `${GOOGLE_SIGN_IN}client`],
    'style-src': ["'self'", "'unsafe-inline'", `${GOOGLE_SIGN_IN}style`],
    'img-src': ["'self'", 'data:', 'https:'],
    'connect-src': [GOOGLE_SIGN_IN],
    'frame-src': [GOOGLE_SIGN_IN],
    'object-src': ["'none'"],
    // Only the shop itself may show it.
    'frame-ancestors': ["'self'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
    ...(upgrade && { 'upgrade-insecure-requests': [] }),
    ...(reportUri && { 'report-uri': [reportUri] }),
  });

/** Reads the settings from an environment object (process.env, or Vite's loadEnv). */
export const settingsFrom = (env) => {
  const apiUrl = apiOrigin(env.VITE_API_URL);
  const reportOnly = (env.CSP_REPORT_ONLY ?? 'true').trim().toLowerCase() !== 'false';
  const configured = (env.CSP_REPORT_URI || '').trim();
  // Without the API's address there is nowhere to send them (the pages' host has no /api).
  const reportUri = configured.toLowerCase() === 'off' ? null : configured || (apiUrl ? `${apiUrl}${API_PREFIX}/security/csp-report` : null);
  return { apiUrl, reportOnly, reportUri, sentry: sentryOrigin(env.VITE_SENTRY_DSN) };
};

/**
 * Every header of a page, as [name, value] pairs. `https`: the site is served over HTTPS (production), which
 * turns on upgrade-insecure-requests. HSTS is left to the host: Vercel sends it on every HTTPS response.
 */
export const securityHeaders = ({ apiUrl = '', reportOnly = true, reportUri = null, https = true, sentry = null } = {}) => {
  // Browsers ignore upgrade-insecure-requests in a Report-Only policy (and say so in the console).
  const strict = strictPolicy({ apiUrl, reportUri, upgrade: https && !reportOnly, sentry });
  const headers = reportOnly
    ? [
        ['Content-Security-Policy', previousPolicy({ apiUrl, sentry })],
        ['Content-Security-Policy-Report-Only', strict],
      ]
    : [['Content-Security-Policy', strict]];
  headers.push(
    ['X-Content-Type-Options', 'nosniff'],
    ['X-Frame-Options', 'DENY'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    // Google sign-in opens a popup that must talk back to this page: same-origin would cut it off.
    ['Cross-Origin-Opener-Policy', 'same-origin-allow-popups'],
    // The site's own files are for the site only.
    ['Cross-Origin-Resource-Policy', 'same-origin'],
    ['Permissions-Policy', PERMISSIONS_POLICY],
  );
  // Cross-Origin-Embedder-Policy is left out on purpose: Google's sign-in iframe and photos from other sites
  // don't send the headers it would require, so it would break both.
  return headers;
};

/** The headers of the Google sign-in frame page: the same, except its own policy and same-origin framing. */
export const googleFrameHeaders = ({ reportUri = null, https = true } = {}) => {
  const headers = [['Content-Security-Policy', googleFramePolicy({ reportUri, upgrade: https })]];
  headers.push(
    ['X-Content-Type-Options', 'nosniff'],
    ['X-Frame-Options', 'SAMEORIGIN'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    ['Cross-Origin-Opener-Policy', 'same-origin-allow-popups'],
    ['Cross-Origin-Resource-Policy', 'same-origin'],
    ['Permissions-Policy', PERMISSIONS_POLICY],
  );
  return headers;
};

/** Header rules as vercel.json wants them: the frame page, and every other path. */
export const headerRules = (options) => [
  { source: '/((?!google-signin\\.html).*)', headers: securityHeaders(options) },
  { source: GOOGLE_FRAME_PATH, headers: googleFrameHeaders(options) },
];

/** The headers of one path, as an object (Vite's servers). */
export const headersFor = (path, options) =>
  Object.fromEntries(path.split('?')[0] === GOOGLE_FRAME_PATH ? googleFrameHeaders(options) : securityHeaders(options));
