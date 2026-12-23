// Text and addresses for metadata (docs/SEO.md).

/** One line of at most `max` characters, cut between words. */
export const shorten = (text, max) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  // By character, not by half of an emoji.
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  return `${chars.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
};

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Text pasted with its formatting, as plain text. "<" in "under <5 kg" is not a tag. */
export const plain = (text) =>
  String(text ?? '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity])
    .replace(/\s+/g, ' ')
    .trim();

export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** JSON for a <script> element: nothing in it can close the element or start another one. */
export const jsonForScript = (data) =>
  JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export const money = (n) => `৳${Number(n).toLocaleString('en-IN')}`;

/**
 * A full http(s) address, or '' when none can be made of it. "/api/..." pictures live on the API's origin.
 * @param {{ url: string; apiOrigin: string }} site
 * @param {string | null | undefined} value
 */
export const absoluteUrl = (site, value) => {
  const text = (value ?? '').trim();
  if (!text) return '';
  const base = text.startsWith('/api/') && site.apiOrigin ? site.apiOrigin : site.url;
  if (!URL.canParse(text, base)) return '';
  const url = new URL(text, base);
  return /^https?:$/.test(url.protocol) ? url.href : '';
};

/** "/category/phones/" and "/category//phones" are "/category/phones". */
export const cleanPath = (path) => `/${path.split(/[?#]/)[0].split('/').filter(Boolean).join('/')}`;

/** What narrows a list down, or searches in it: endless combinations, none of them worth a place in search results. */
const FILTERS = ['q', 'search', 'mode', 'category', 'brand', 'min', 'max', 'rating', 'stock', 'deal'];

/**
 * How a list's address counts for search engines. Searches and filtered lists: not indexed. Pages 2, 3…: each its own
 * page, as Google asks. Sorting, tabs and tracking parameters (utm_*, fbclid…): the same page as without them.
 * @param {string} path
 * @param {URLSearchParams} params
 * @returns {{ index: boolean; path: string; page: number }}
 */
export const listAddress = (path, params) => {
  const page = Math.min(10_000, Math.max(1, Math.floor(Number(params.get('page'))) || 1));
  return { index: !FILTERS.some((f) => params.get(f)), path: page > 1 ? `${path}?page=${page}` : path, page };
};
