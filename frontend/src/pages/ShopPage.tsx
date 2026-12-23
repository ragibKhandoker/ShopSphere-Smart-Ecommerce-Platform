import { Sparkles } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { searchSeo } from '../../seo/pages.mjs';
import { listAddress } from '../../seo/text.mjs';
import { api } from '../api/client.ts';
import { searchApi } from '../api/searchApi.ts';
import ProductBrowser from '../components/filters/ProductBrowser.tsx';
import SemanticResults from '../components/search/SemanticResults.tsx';
import { site } from '../config/seo.ts';
import { useCategories } from '../context/CategoryContext.tsx';
import useSeo from '../hooks/useSeo.ts';
import useSmartSearch from '../hooks/useSmartSearch.ts';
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
// ?q=...&mode=smart: Smart search, results by meaning (components/search/SemanticResults.tsx, docs/SEMANTIC_SEARCH.md).
export default function ShopPage() {
  const { tree, categories } = useCategories();
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const smartMode = params.get('mode') === 'smart' && q.length >= 2;
  const smart = useSmartSearch();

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
  const heading = q ? `${smartMode ? 'Smart search' : 'Search results'} for “${q}”` : name || 'All products';
  const place = q ? (smartMode ? 'Smart search' : 'Search') : name;
  /** The same search by meaning: the shop's filters don't all apply there, so only the query and category go along. */
  const smartHref = (() => {
    const next = new URLSearchParams({ q, mode: 'smart' });
    const category = params.get('category');
    if (category) next.set('category', category);
    return `/shop?${next}`;
  })();
  // The whole shop has its own (seo/config.mjs). A search or a filter is for the visitor, not for search engines.
  useSeo(listAddress('/shop', params).index ? null : searchSeo(site, heading));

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

      {smartMode ? (
        <SemanticResults key={q} q={q} />
      ) : (
        <>
          {q && smart.available && (
            <p className="smart-results__offer">
              <Sparkles size={15} aria-hidden="true" />
              <span>Not quite what you meant?</span>
              <Link to={smartHref}>Try Smart search for “{q}”</Link>
            </p>
          )}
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
        </>
      )}
    </div>
  );
}
