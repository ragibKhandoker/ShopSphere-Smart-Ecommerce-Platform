import { PackageSearch, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useCategories } from '../../context/CategoryContext.tsx';
import type { CategoryNode } from '../../types/category.ts';
import type { FilterValues, LoadProducts, ProductSort } from '../../types/filters.ts';
import { productCountText } from '../../utils/categories.ts';
import { NO_FILTERS, SORT_OPTIONS, changeFilters, filterChips, readFilters, readPage, readSort } from '../../utils/productFilters.ts';
import Pagination from '../common/Pagination.tsx';
import ProductGrid from '../product/ProductGrid.jsx';
import FilterSheet from './FilterSheet.tsx';
import ProductFilters from './ProductFilters.tsx';

/** Several boxes ticked in a row ask the server once. */
const FILTER_DELAY = 200;

interface ProductBrowserProps {
  /** Keep it the same between renders (useCallback), and give the browser another `key` when it changes. */
  load: LoadProducts;
  /** What the category filter offers. */
  categories: CategoryNode[];
  /** Shown when there is nothing here even without filters. */
  empty: ReactNode;
  /** What the list's own order is called, when nothing is searched for. */
  usualOrder?: string;
  pageSize?: number;
  /** No brand filter: on a brand's own page. */
  hideBrands?: boolean;
}

/**
 * Products with filters, sorting and pages: the body of the shop and of every category and brand page. What is
 * chosen is kept in the URL (utils/productFilters.ts), and the server does the work.
 */
export default function ProductBrowser({ load, categories, empty, usualOrder, pageSize = 24, hideBrands }: ProductBrowserProps) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const { categories: allCategories } = useCategories();

  const values = hideBrands ? { ...readFilters(params), brand: [] } : readFilters(params);
  const sort = readSort(params);
  const page = readPage(params);
  // As text, so the products load again only when something really changed.
  const filterKey = JSON.stringify(values);

  const [data, setData] = useState<Awaited<ReturnType<LoadProducts>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const toolbar = useRef<HTMLDivElement>(null);
  const loadedFilters = useRef(filterKey);
  const shownPage = useRef(page);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const timer = setTimeout(
      () => {
        loadedFilters.current = filterKey;
        load({ ...(JSON.parse(filterKey) as FilterValues), sort, page, limit: pageSize })
          .then((res) => !cancelled && setData(res))
          .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.'))
          .finally(() => !cancelled && setLoading(false));
      },
      loadedFilters.current === filterKey ? 0 : FILTER_DELAY,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [load, filterKey, sort, page, pageSize, attempt]);

  // Another page of products: start at its top, not down by the page numbers.
  useEffect(() => {
    if (shownPage.current !== page) toolbar.current?.scrollIntoView({ block: 'start' });
    shownPage.current = page;
  }, [page]);

  const change = (changes: Partial<FilterValues> & { sort?: ProductSort }) => setParams(changeFilters(params, changes));
  const clearAll = () => change(NO_FILTERS);

  const chips = filterChips(values, (slug) => allCategories.find((c) => c.slug === slug)?.name);
  const hrefFor = (to: number) => {
    const next = new URLSearchParams(params);
    if (to > 1) next.set('page', String(to));
    else next.delete('page');
    const query = next.toString();
    return `${pathname}${query ? `?${query}` : ''}`;
  };
  // A page number past the end (an old link, or products removed since).
  const pastEnd = Boolean(data && data.total > 0 && data.products.length === 0);

  return (
    <div className="shop__layout">
      <aside className="cat-page__filters" aria-label="Filters">
        <div className="cat-page__filters-head">
          <h2>Filters</h2>
          {chips.length > 0 && (
            <button type="button" onClick={clearAll}>
              Clear all
            </button>
          )}
        </div>
        <ProductFilters values={values} facets={data?.facets} categories={categories} hideBrands={hideBrands} onChange={change} />
      </aside>

      <section className="shop__main" aria-label="Products">
        <div className="cat-toolbar" ref={toolbar}>
          <p aria-live="polite">
            {loading && 'Loading products…'}
            {!loading && !error && data && (
              <>
                <strong>{productCountText(data.total)}</strong>
                {chips.length > 0 && (data.total === 1 ? ' matches your filters' : ' match your filters')}
              </>
            )}
          </p>
          <button type="button" className="btn btn--ghost btn--sm cat-toolbar__filter" onClick={() => setSheetOpen(true)} aria-haspopup="dialog">
            <SlidersHorizontal size={15} aria-hidden="true" /> Filters
            {chips.length > 0 && <span className="filter-count">{chips.length}</span>}
          </button>
          <label className="shop__sort">
            <span>Sort by</span>
            <select value={sort} onChange={(e) => change({ sort: e.target.value as ProductSort })}>
              {SORT_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.value === 'relevance' && usualOrder ? usualOrder : s.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {chips.length > 0 && (
          <ul className="filter-chips" aria-label="Chosen filters">
            {chips.map((c) => (
              <li key={c.key}>
                <button type="button" onClick={() => change(c.without)} aria-label={`Remove filter: ${c.label}`}>
                  {c.label} <X size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="filter-chips__clear" onClick={clearAll}>
                Clear all filters
              </button>
            </li>
          </ul>
        )}

        {error ? (
          <div className="empty-state empty-state--error">
            <strong>Couldn’t load the products</strong>
            <span>{error}</span>
            <button type="button" className="btn btn--ghost" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </button>
          </div>
        ) : loading || !data ? (
          <div aria-busy="true">
            <ProductGrid products={undefined} loading skeletons={Math.max(4, data?.products.length ?? 8)} />
          </div>
        ) : data.products.length > 0 ? (
          <>
            <ProductGrid products={data.products} loading={false} showAvailability />
            <Pagination page={data.page} pages={data.pages} hrefFor={hrefFor} />
          </>
        ) : (
          <div className="empty-state cat-page__state">
            <span className="acc-empty__icon" aria-hidden="true">
              <PackageSearch size={28} />
            </span>
            {pastEnd ? (
              <>
                <strong>There are no more products on this page</strong>
                <Link to={hrefFor(1)} className="btn btn--primary">
                  Go to the first page
                </Link>
              </>
            ) : chips.length > 0 ? (
              <>
                <strong>No products match your filters</strong>
                <p>Try removing a filter or widening the price range.</p>
                <button type="button" className="btn btn--primary" onClick={clearAll}>
                  Clear all filters
                </button>
              </>
            ) : (
              empty
            )}
          </div>
        )}
      </section>

      {sheetOpen && (
        <FilterSheet
          values={values}
          facets={data?.facets}
          total={data?.total}
          categories={categories}
          hideBrands={hideBrands}
          load={load}
          onApply={(chosen) => JSON.stringify(chosen) !== filterKey && change(chosen)}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  );
}
