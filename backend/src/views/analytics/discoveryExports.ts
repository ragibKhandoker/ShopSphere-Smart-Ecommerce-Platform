import type { FailedSearchAnalytics, ProductViewAnalytics, WishlistAnalytics } from '@shopsphere/shared';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { toCsv } from '../../utils/csv.ts';

// CSV downloads of Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md), with the filters of the page.
// Searches, products and counts only: never a searcher, viewer, customer or account.

export const failedSearchesCsv = (a: BeforeJson<FailedSearchAnalytics>) =>
  toCsv(
    [
      { key: 'rank', label: 'Rank' },
      { key: 'query', label: 'Search' },
      { key: 'frequency', label: 'Failed searches' },
      { key: 'uniqueSearchers', label: 'Different searchers' },
      { key: 'previousFrequency', label: 'Failed searches, period before' },
      { key: 'growth', label: 'Growth (%)' },
      { key: 'lastSearchedAt', label: 'Last searched (UTC)' },
      { key: 'category', label: 'Related category' },
      { key: 'suggestions', label: 'Products with similar words' },
    ],
    a.rows.map((r, i) => ({
      rank: i + 1,
      query: r.query,
      frequency: r.frequency,
      uniqueSearchers: r.uniqueSearchers,
      previousFrequency: r.previousFrequency,
      growth: r.growth,
      lastSearchedAt: r.lastSearchedAt,
      category: r.category ?? '',
      suggestions: r.suggestions.map((s) => s.title).join('; '),
    })),
  );

export const productViewsCsv = (a: BeforeJson<ProductViewAnalytics>) =>
  toCsv(
    [
      { key: 'rank', label: 'Rank' },
      { key: 'product', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'views', label: 'Views' },
      { key: 'uniqueViews', label: 'Unique views' },
      { key: 'previousViews', label: 'Views, period before' },
      { key: 'growth', label: 'View growth (%)' },
      { key: 'wishlistActive', label: 'In wishlists now' },
      { key: 'unitsSold', label: 'Units sold' },
      { key: 'conversion', label: 'Conversion, estimated (%)' },
      { key: 'conversionBase', label: 'Signed-in viewers (conversion base)' },
      { key: 'price', label: 'Price now (BDT)' },
      { key: 'stock', label: 'Stock now' },
      { key: 'listed', label: 'Listed now' },
    ],
    a.rows.map((r, i) => ({
      rank: i + 1,
      product: r.title,
      category: r.category ?? '',
      views: r.views,
      uniqueViews: r.uniqueViews,
      previousViews: r.previousViews,
      growth: r.growth,
      wishlistActive: r.wishlistActive,
      unitsSold: r.unitsSold,
      conversion: r.conversion.rate,
      conversionBase: r.conversion.viewers,
      price: r.price,
      stock: r.stock,
      listed: r.listed ? 'yes' : 'no',
    })),
  );

export const wishlistsCsv = (a: BeforeJson<WishlistAnalytics>) =>
  toCsv(
    [
      { key: 'rank', label: 'Rank' },
      { key: 'product', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'activeEntries', label: 'In wishlists now' },
      { key: 'additions', label: 'Additions' },
      { key: 'removals', label: 'Removals' },
      { key: 'uniqueCustomers', label: 'Different customers who added it' },
      { key: 'previousAdditions', label: 'Additions, period before' },
      { key: 'growth', label: 'Growth (%)' },
      { key: 'unitsSold', label: 'Units sold' },
      { key: 'price', label: 'Price now (BDT)' },
      { key: 'stock', label: 'Stock now' },
    ],
    a.rows.map((r, i) => ({
      rank: i + 1,
      product: r.title,
      category: r.category ?? '',
      activeEntries: r.activeEntries,
      additions: r.additions,
      removals: r.removals,
      uniqueCustomers: r.uniqueCustomers,
      previousAdditions: r.previousAdditions,
      growth: r.growth,
      unitsSold: r.unitsSold,
      price: r.price,
      stock: r.stock,
    })),
  );
