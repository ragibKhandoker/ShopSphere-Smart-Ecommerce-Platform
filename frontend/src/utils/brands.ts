import type { ChosenBrand } from '../components/brand/BrandSelect.tsx';
import type { Brand } from '../types/brand.ts';

export const brandUrl = (slug: string) => `/brand/${slug}`;

/** "https://www.samsung.com/bd/" as "samsung.com/bd". */
export const websiteLabel = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/**
 * The brand field of a saved product form. Left out while unchanged, so a product keeps a brand that only
 * has a name (from before the brand list) or that was deactivated since.
 */
export const brandChange = (chosen: ChosenBrand, before: { brand: string; brandId?: string | null } | null) =>
  before && chosen.name === before.brand && chosen.id === (before.brandId ?? null) ? {} : { brandId: chosen.id };

/** Title and description of a brand's page in search results and shared links. */
export const brandSeo = ({ name }: Pick<Brand, 'name'>) => ({
  title: `${name} Products - Shop All ${name} Products Online`,
  description: `Explore all ${name} products available in our store. Discover the latest ${name} products, offers, and deals.`,
});
