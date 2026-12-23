// Vercel Function behind the shop's public pages for crawlers only: the "has" rule in vercel.json picks them by their
// User-Agent. They get the same app, with the page's title, preview and structured data already in it (docs/SEO.md).
import { crawlerPage } from '../seo/server.mjs';
import { requestInfo } from '../seo/vercel.mjs';

export const GET = async (request) => {
  const { origin, params, site, ask } = requestInfo(request);
  const pathname = `/${params.get('path') ?? ''}`;
  const app = await fetch(`${origin}/index.html`, { signal: AbortSignal.timeout(8000) });
  if (!app.ok) return new Response('Try again later', { status: 503, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  return crawlerPage({ site, ask, html: await app.text(), pathname, params });
};

export const HEAD = GET;
