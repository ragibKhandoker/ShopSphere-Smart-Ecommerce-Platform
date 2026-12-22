// The page social networks' robots get for a product link (docs/PRODUCT_SHARING.md). They don't run the React app, so
// the API makes a small page with the product's Open Graph tags, and this passes it on from the website's address.
// Used by api/product-preview.js (the live site) and vite.config.js (dev and preview).
import { API_PREFIX } from './api-version.mjs';

/** A server that has been asleep needs time to wake up; most robots have given up by then anyway. */
const TIMEOUT = 20_000;

const html = (status, body) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

/** A product's id, or its slug (shared links). */
const PRODUCT_REF = /^[a-z\d]+(-[a-z\d]+)*$/i;

export const productPreview = async (id, apiUrl) => {
  if (!id || id.length > 120 || !PRODUCT_REF.test(id)) return html(404, '<!DOCTYPE html><title>Product not found | ShopSphere</title>');
  try {
    const res = await fetch(`${apiUrl}${API_PREFIX}/products/${id}/link-preview`, { signal: AbortSignal.timeout(TIMEOUT) });
    if (res.ok || res.status === 404) return html(res.status, await res.text());
    console.error(`Link preview of ${id}: the API answered ${res.status}`);
  } catch (err) {
    console.error(`Link preview of ${id}: ${err.message}`);
  }
  // An error, not an empty page: networks remember what they read, and try again after an error.
  return html(503, '<!DOCTYPE html><title>ShopSphere</title>');
};
