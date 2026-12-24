import type { SitemapEntry, SitemapSection } from '@shopsphere/shared';
import Brand from '../../models/Brand.ts';
import HelpArticle from '../../models/HelpArticle.ts';
import LegalPage, { ALWAYS_OPEN_LEGAL_SLUGS, legalPath } from '../../models/LegalPage.ts';
import Product, { LISTED } from '../../models/Product.js';
import User from '../../models/User.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { countListedProducts, loadCategoryTree, sumCounts, visibleSubtree } from '../categoryTree.ts';
import { OPEN_STORE } from '../stores.ts';

// The pages of the shop that search engines should know (docs/SEO.md): only what every visitor can open and find.
// Drafts, archived, hidden, unlisted and moderated products, hidden categories and closed stores are never here.

type Entry = BeforeJson<SitemapEntry>;
interface Section {
  count(): Promise<number>;
  page(skip: number, limit: number): Promise<Entry[]>;
}

/** A sitemap file may have 50,000 addresses. Fewer keep each one quick to make. */
export const SITEMAP_PAGE = 5000;

const at = (date: unknown) => (date instanceof Date ? date : null);

/** A section small enough to be listed whole. */
const whole = (list: () => Promise<Entry[]>): Section => ({
  count: async () => (await list()).length,
  page: async (skip, limit) => (await list()).slice(skip, skip + limit),
});

// One that names another page as the original isn't a page for search engines.
const PRODUCTS = { ...LISTED, canonicalPath: null };

export const SITEMAP_SECTIONS: Record<SitemapSection, Section> = {
  products: {
    count: () => Product.countDocuments(PRODUCTS),
    page: async (skip, limit) =>
      (await Product.find(PRODUCTS).sort({ _id: 1 }).skip(skip).limit(limit).select('slug updatedAt').lean()).map((p) => ({
        path: `/product/${encodeURIComponent(p.slug || String(p._id))}`,
        lastmod: at(p.updatedAt),
      })),
  },
  // Empty categories and brands say "noindex" (frontend/seo/pages.mjs): they aren't listed either.
  categories: whole(async () => {
    const [tree, counts] = await Promise.all([loadCategoryTree(), countListedProducts()]);
    return tree.all.filter((c) => c.visible && sumCounts(visibleSubtree(c), counts) > 0).map((c) => ({ path: `/category/${c.path}`, lastmod: at(c.updatedAt) }));
  }),
  brands: whole(async () => {
    const used = await Product.distinct('brandId', LISTED);
    return (await Brand.find({ _id: { $in: used }, isActive: true }).sort({ _id: 1 }).select('slug updatedAt').lean()).map((b) => ({ path: `/brand/${b.slug}`, lastmod: at(b.updatedAt) }));
  }),
  stores: {
    count: () => User.countDocuments(OPEN_STORE),
    // No date: the account changes for reasons that have nothing to do with the store's page.
    page: async (skip, limit) =>
      ((await User.find(OPEN_STORE).sort({ _id: 1 }).skip(skip).limit(limit).select('seller.slug').lean()) as unknown as { seller?: { slug?: string } }[])
        .filter((u) => u.seller?.slug)
        .map((u) => ({ path: `/store/${encodeURIComponent(String(u.seller?.slug))}`, lastmod: null })),
  },
  help: whole(async () =>
    (await HelpArticle.find({ status: 'published' }).sort({ _id: 1 }).select('slug updatedAt').lean()).map((a) => ({ path: `/help/${a.slug}`, lastmod: at(a.updatedAt) })),
  ),
  // The privacy notice, the contact page and the cookie policy are always open: seo/config.mjs lists them already.
  legal: whole(async () =>
    (await LegalPage.find({ status: 'published', slug: { $nin: ALWAYS_OPEN_LEGAL_SLUGS } }).sort({ _id: 1 }).select('slug published.publishedAt').lean()).map((p) => ({
      path: legalPath(p.slug),
      lastmod: at(p.published?.publishedAt),
    })),
  ),
};

/** The files with something in them, in order. */
export const sitemapFiles = async () => {
  const sections = Object.entries(SITEMAP_SECTIONS);
  const counts = await Promise.all(sections.map(([, section]) => section.count()));
  return sections.flatMap(([name], i) => Array.from({ length: Math.ceil(counts[i] / SITEMAP_PAGE) }, (_, n) => ({ name: `${name}-${n + 1}` })));
};

export const sitemapPage = (section: SitemapSection, page: number) => SITEMAP_SECTIONS[section].page((page - 1) * SITEMAP_PAGE, SITEMAP_PAGE);
