// The API version the shop talks to (docs/API_VERSIONING.md). One source for the app (src/config/api.ts), the
// link previews (link-preview.mjs), the security headers' report address (security-headers.mjs) and the dev
// server (vite.config.js). Plain JavaScript without imports: Node, Vercel and Vite all load it as it is.
//
// Moving the shop to a new version: change API_VERSION, once the backend serves it.

export const API_VERSION = 'v1';

/** "/api/v1": the start of every API path. */
export const API_PREFIX = `/api/${API_VERSION}`;

/**
 * The API's origin from VITE_API_URL: "https://api.example.com/" -> "https://api.example.com"; empty when the
 * API is on this site. An address that already ends in /api or /api/v1 is accepted too, so the prefix is
 * never doubled (/api/v1/api/v1).
 * @param {string | undefined | null} value
 * @returns {string}
 */
export const apiOrigin = (value) =>
  (value ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api(\/v\d+)?$/i, '');
