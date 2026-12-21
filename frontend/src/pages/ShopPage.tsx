import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.ts';
import { searchApi } from '../api/searchApi.ts';
import ProductBrowser from '../components/filters/ProductBrowser.tsx';
import { useCategories } from '../context/CategoryContext.tsx';
import useSeo from '../hooks/useSeo.ts';
import type { SearchResultFilters } from '../types/discovery.ts';
import type { ProductListQuery } from '../types/filters.ts';
import { filterChips, readFilters } from '../utils/productFilters.ts';

/** The filters in use, as numbers where they are numbers. */
const searchFilters = (f: ProductListQuery): SearchResultFilters => {
  const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);
  return {
    ...(f.category.length && { category: f.category }),
    ...(f.brand.length && { brand: f.brand }),
    minPrice: num(f.minPrice),
    maxPrice: num(f.maxPrice),
    rating: num(f.rating),
    ...(f.stock.length && { stock: f.stock }),
    ...(f.deal.length && { deal: f.deal }),
  };
};

// /shop: every product, or the results of a search (?q=). The filters are in the URL too.
export default function ShopPage() {
  const { tree, categories } = useCategories();
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();

  const load = useCallback(
    async (query: ProductListQuery) => {
      const list = await api.getProducts({ ...query, search: q, facets: true });
      // The first page of a search's results: counted for the shops' failed-search analytics (with consent only).
      if (q.length >= 2 && (query.page ?? 1) === 1) searchApi.results({ keyword: q, filters: searchFilters(query) });
      return list;
    },
    [q],
  );

  // Links like "Flash Deals" open the shop with one filter chosen: the page is called after it.
  const values = readFilters(params);
  const chips = filterChips(values, (slug) => categories.find((c) => c.slug === slug)?.name);
  const name = chips.length === 1 && (values.deal.length || values.category.length) ? chips[0].label : '';
  const heading = q ? `Search results for “${q}”` : name || 'All products';
  const place = q ? 'Search' : name;
  useSeo({ title: `${heading} | ShopSphere` });

  return (
    <div className="container shop">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        {place ? <Link to="/shop">Shop</Link> : <span aria-current="page">Shop</span>}
        {place && (
          <>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{place}</span>
          </>
        )}
      </nav>

      <h1 className="shop__title">{heading}</h1>

      <ProductBrowser
        key={q}
        load={load}
        categories={tree}
        empty={
          <>
            <strong>{q ? `Nothing found for “${q}”` : 'No products yet'}</strong>
            <p>{q ? 'Check the spelling, or try a shorter or more general word.' : 'New products are added often. Please come back soon.'}</p>
            <Link to={q ? '/shop' : '/'} className="btn btn--primary">
              {q ? 'Browse all products' : 'Go to the home page'}
            </Link>
          </>
        }
      />
    </div>
  );
}
