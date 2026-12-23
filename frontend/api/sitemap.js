// Vercel Function behind /sitemap.xml and /sitemaps/<name>.xml (docs/SEO.md).
import { sitemapReply } from '../seo/server.mjs';
import { requestInfo } from '../seo/vercel.mjs';

export const GET = (request) => {
  const { site, ask, params } = requestInfo(request);
  return sitemapReply({ site, ask, name: params.get('name') ?? '' });
};

export const HEAD = GET;
