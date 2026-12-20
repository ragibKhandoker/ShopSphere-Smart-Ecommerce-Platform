// Vercel Function behind /product/:id for social networks' robots only: the "has" rule in vercel.json picks them by
// their User-Agent. Everyone else gets the app. Needs VITE_API_URL, which the site has already.
import { productPreview } from '../link-preview.mjs';

export const GET = (request) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  const id = searchParams.get('id') ?? pathname.match(/^\/product\/([^/]+)/)?.[1];
  return productPreview(id, (process.env.VITE_API_URL ?? '').trim().replace(/\/+$/, ''));
};

export const HEAD = GET;
