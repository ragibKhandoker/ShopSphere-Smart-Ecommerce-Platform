// Vercel Function behind /robots.txt (docs/SEO.md). Doesn't need the API.
import { robotsReply } from '../seo/server.mjs';
import { requestInfo } from '../seo/vercel.mjs';

export const GET = (request) => {
  const { site, production } = requestInfo(request);
  return robotsReply(site, { open: production });
};

export const HEAD = GET;
