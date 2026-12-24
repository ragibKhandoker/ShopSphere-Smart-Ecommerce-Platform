// /api/v1/seo: what the website's sitemap lists (docs/SEO.md). Public pages only.
import type { ApiOk, IsoDate } from './common.ts';

export type SitemapSection = 'products' | 'categories' | 'brands' | 'stores' | 'help' | 'legal';

/** GET /seo/sitemap. The files the sitemap is made of: "products-1", "products-2", "categories-1". Empty sections are left out. */
export type SitemapIndexResponse = ApiOk<{ files: { name: string }[] }>;

export interface SitemapEntry {
  /** On the website: "/product/galaxy-a55". */
  path: string;
  /** When its content last changed. null: not known. */
  lastmod: IsoDate | null;
}

/** GET /seo/sitemap/:section?page= */
export type SitemapSectionResponse = ApiOk<{ entries: SitemapEntry[] }>;
