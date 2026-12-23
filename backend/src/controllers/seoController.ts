import type { SitemapIndexResponse, SitemapSectionResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { sitemapFiles, sitemapPage } from '../services/seo/sitemap.service.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { sitemapSectionRequest } from '../validators/seoValidator.ts';

// The website's sitemap as data (docs/SEO.md). The website turns it into XML: only it knows its own address.

// GET /api/v1/seo/sitemap
export const getSitemap = async (_req: Request, res: Reply<SitemapIndexResponse>) => {
  res.json({ success: true, files: await sitemapFiles() });
};

// GET /api/v1/seo/sitemap/:section?page=1
export const getSitemapSection = async (req: Request, res: Reply<SitemapSectionResponse>) => {
  const { params, query } = validated(req, sitemapSectionRequest);
  const entries = await sitemapPage(params.section, query.page);
  if (!entries.length) return fail(res, 404, 'SITEMAP_NOT_FOUND', 'There is no such part of the sitemap');
  res.json({ success: true, entries });
};
