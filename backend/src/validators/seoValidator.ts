import * as z from 'zod';
import type { SitemapSection } from '@shopsphere/shared';
import { paging, refuseWith } from './commonValidator.ts';

const SECTIONS = ['products', 'categories', 'brands', 'stores', 'help', 'legal'] as const satisfies readonly SitemapSection[];

// GET /api/v1/seo/sitemap/:section?page=1
export const sitemapSectionRequest = {
  params: z.object({ section: z.enum(SECTIONS, { error: 'There is no such part of the sitemap', ...refuseWith('SITEMAP_NOT_FOUND', 404) }) }),
  query: z.object({ page: paging(1).page }),
};
