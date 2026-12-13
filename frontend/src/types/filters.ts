// The product filters: from the API contract (shared/src/product.ts), and how the pages hold them.
import type { ProductFacets, ProductFilters, ProductList, ProductSort } from '@shopsphere/shared';

export type { ProductDeal, ProductFacets, ProductSort, StockStatus } from '@shopsphere/shared';

/** Every filter; '' or an empty list when it isn't used. */
export type FilterValues = Required<ProductFilters>;

/** One page of a filtered list. */
export interface ProductListQuery extends FilterValues {
  sort?: ProductSort;
  page?: number;
  limit: number;
}

/** Where a page's products come from: the whole shop, a search, or one category. */
export type LoadProducts = (query: ProductListQuery) => Promise<ProductList & { facets?: ProductFacets }>;
