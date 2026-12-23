import type { SemanticSearchQuery, SemanticSearchResult, SemanticUnavailableReason } from '@shopsphere/shared';
import { Info, PackageSearch, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client.ts';
import { useCategories } from '../../context/CategoryContext.tsx';
import useSemanticSearch from '../../hooks/useSemanticSearch.ts';
import { optionLabel } from '../../utils/categories.ts';
import { formatPrice } from '../../utils/format.js';
import { readPage } from '../../utils/productFilters.ts';
import Pagination from '../common/Pagination.tsx';
import ProductCard from '../product/ProductCard.tsx';
import ProductGrid from '../product/ProductGrid.jsx';

// Smart search results (/shop?q=...&mode=smart, docs/SEMANTIC_SEARCH.md): products by meaning and by words, best
// first, with the shop's own product cards. The filters live in the URL like the shop's, so pages and links work.

const PAGE_SIZE = 12;

/** Why the results are keyword results, in the shopper's words. */
const KEYWORD_ONLY: Record<SemanticUnavailableReason, string> = {
  disabled: 'Smart search is turned off, so these are keyword results.',
  not_configured: 'Smart search isn’t set up yet, so these are keyword results.',
  not_atlas: 'Smart search isn’t available on this shop, so these are keyword results.',
  index_missing: 'Smart search is getting ready. For now these are keyword results.',
  busy: 'Smart search is very busy, so these are keyword results. Try again in a minute.',
  embedding_failed: 'Smart search couldn’t read your search just now, so these are keyword results.',
};

/** How well a result fits, for its card: shoppers get a word, the numbers are in the tooltip. */
const matchLabel = ({ score }: SemanticSearchResult) => {
  if (score.exactName) return 'Exact name match';
  if (score.relevance >= 0.85) return 'Top match';
  if (score.relevance >= 0.6) return 'Strong match';
  return 'Related';
};

const matchDetails = ({ score }: SemanticSearchResult) =>
  [
    `Relevance ${Math.round(score.relevance * 100)}%`,
    score.semantic !== null && `meaning ${Math.round(score.semantic * 100)}%`,
    score.keyword !== null && 'keyword match',
  ]
    .filter(Boolean)
    .join(' · ');

const readNumber = (value: string | null) => (value && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : undefined);

export default function SemanticResults({ q }: { q: string }) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const { categories } = useCategories();
  const [brands, setBrands] = useState<string[]>([]);
  const top = useRef<HTMLDivElement>(null);

  const category = params.get('category') ?? '';
  const brand = params.get('brand') ?? '';
  const minPrice = readNumber(params.get('minPrice'));
  const maxPrice = readNumber(params.get('maxPrice'));
  const inStock = params.get('inStock') === 'true';
  const hints = params.get('hints') !== 'false';
  const page = readPage(params);

  const query: SemanticSearchQuery = {
    q,
    page,
    limit: PAGE_SIZE,
    ...(category && { category: category.split(',') }),
    ...(brand && { brand: [brand] }),
    ...(minPrice !== undefined && { minPrice }),
    ...(maxPrice !== undefined && { maxPrice }),
    ...(inStock && { inStock }),
    ...(!hints && { hints: false }),
  };
  const { data, error, loading, retry } = useSemanticSearch(q.length >= 2 ? query : null);

  const [priceFrom, setPriceFrom] = useState(minPrice?.toString() ?? '');
  const [priceTo, setPriceTo] = useState(maxPrice?.toString() ?? '');
  useEffect(() => {
    setPriceFrom(minPrice?.toString() ?? '');
    setPriceTo(maxPrice?.toString() ?? '');
  }, [minPrice, maxPrice]);

  useEffect(() => {
    api
      .getBrands()
      .then((list) => setBrands(list.map((b) => b.name)))
      .catch(() => setBrands([]));
  }, []);

  // Another page: start at the top of the results.
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current !== page) top.current?.scrollIntoView({ block: 'start' });
    shownPage.current = page;
  }, [page]);

  /** Changes filters (null removes one) and goes back to the first page. */
  const change = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
    }
    next.delete('page');
    setParams(next);
  };

  const applyPrice = (e: FormEvent) => {
    e.preventDefault();
    const from = readNumber(priceFrom);
    const to = readNumber(priceTo);
    // Typed the wrong way round: swapped, not refused.
    const [low, high] = from !== undefined && to !== undefined && from > to ? [to, from] : [from, to];
    change({ minPrice: low?.toString() ?? null, maxPrice: high?.toString() ?? null });
  };

  const hrefFor = (to: number) => {
    const next = new URLSearchParams(params);
    if (to > 1) next.set('page', String(to));
    else next.delete('page');
    return `${pathname}?${next}`;
  };
  const keywordHref = (() => {
    const next = new URLSearchParams(params);
    next.delete('mode');
    next.delete('page');
    next.delete('hints');
    next.delete('inStock');
    return `${pathname}?${next}`;
  })();

  const info = data?.search;
  const keywordOnly = info && info.mode === 'keyword' && info.requestedMode !== 'keyword' ? info.semantic.reason : undefined;
  const fromWords = data?.hints ?? {};
  const wordChips = [
    fromWords.minPrice !== undefined && minPrice === undefined && `From ${formatPrice(fromWords.minPrice)}`,
    fromWords.maxPrice !== undefined && maxPrice === undefined && `Up to ${formatPrice(fromWords.maxPrice)}`,
    fromWords.inStock && !inStock && 'In stock',
  ].filter((chip): chip is string => Boolean(chip));
  const filtered = Boolean(category || brand || minPrice !== undefined || maxPrice !== undefined || inStock || wordChips.length);
  const pastEnd = Boolean(data && data.total > 0 && data.results.length === 0);

  return (
    <div className="smart-results" ref={top}>
      <div className="smart-results__banner">
        <span className="smart-results__badge">
          <Sparkles size={15} aria-hidden="true" /> Smart search
        </span>
        <p>Results by what your search means, with exact names first.</p>
        <Link to={keywordHref} className="smart-results__switch">
          Use keyword search instead
        </Link>
      </div>

      <form className="smart-filters" onSubmit={applyPrice} aria-label="Filters">
        <label className="smart-filters__field">
          <span>Category</span>
          <select value={category.includes(',') ? '' : category} onChange={(e) => change({ category: e.target.value || null })}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {optionLabel(c.name, c.level)}
              </option>
            ))}
          </select>
        </label>
        <label className="smart-filters__field">
          <span>Brand</span>
          <select value={brand} onChange={(e) => change({ brand: e.target.value || null })}>
            <option value="">All brands</option>
            {brand && !brands.includes(brand) && <option value={brand}>{brand}</option>}
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="smart-filters__price">
          <legend>Price (৳)</legend>
          <input type="number" inputMode="numeric" min={0} placeholder="Min" aria-label="Lowest price" value={priceFrom} onChange={(e) => setPriceFrom(e.target.value)} />
          <span aria-hidden="true">–</span>
          <input type="number" inputMode="numeric" min={0} placeholder="Max" aria-label="Highest price" value={priceTo} onChange={(e) => setPriceTo(e.target.value)} />
          <button type="submit" className="btn btn--ghost btn--sm">
            Apply
          </button>
        </fieldset>
        <label className="smart-filters__check">
          <input type="checkbox" checked={inStock} onChange={(e) => change({ inStock: e.target.checked ? 'true' : null })} />
          <span>In stock only</span>
        </label>
      </form>

      {keywordOnly && (
        <p className="smart-results__notice" role="status">
          <Info size={16} aria-hidden="true" /> {KEYWORD_ONLY[keywordOnly]}
        </p>
      )}

      <div className="cat-toolbar">
        <p aria-live="polite">
          {loading && 'Finding the best matches…'}
          {!loading && !error && data && (
            <>
              <strong>{data.total.toLocaleString('en-IN')}</strong> {data.total === 1 ? 'match' : 'matches'}
              {filtered && ' with your filters'}
            </>
          )}
        </p>
      </div>

      {(wordChips.length > 0 || filtered) && (
        <ul className="filter-chips" aria-label="Filters in use">
          {wordChips.length > 0 && (
            <li>
              <button type="button" className="filter-chips__words" onClick={() => change({ hints: 'false' })} aria-label={`Remove the filters read from your search: ${wordChips.join(', ')}`}>
                <Sparkles size={13} aria-hidden="true" /> {wordChips.join(' · ')} <small>from your search</small> <X size={13} aria-hidden="true" />
              </button>
            </li>
          )}
          {minPrice !== undefined && (
            <li>
              <button type="button" onClick={() => change({ minPrice: null })} aria-label="Remove the lowest price">
                From {formatPrice(minPrice)} <X size={13} aria-hidden="true" />
              </button>
            </li>
          )}
          {maxPrice !== undefined && (
            <li>
              <button type="button" onClick={() => change({ maxPrice: null })} aria-label="Remove the highest price">
                Up to {formatPrice(maxPrice)} <X size={13} aria-hidden="true" />
              </button>
            </li>
          )}
          {(category || brand || minPrice !== undefined || maxPrice !== undefined || inStock) && (
            <li>
              <button type="button" className="filter-chips__clear" onClick={() => change({ category: null, brand: null, minPrice: null, maxPrice: null, inStock: null })}>
                Clear all filters
              </button>
            </li>
          )}
        </ul>
      )}

      {error ? (
        <div className="empty-state empty-state--error" role="alert">
          <strong>Couldn’t load the results</strong>
          <span>{error}</span>
          <div className="smart-results__actions">
            <button type="button" className="btn btn--primary" onClick={retry}>
              Try again
            </button>
            <Link to={keywordHref} className="btn btn--ghost">
              Use keyword search
            </Link>
          </div>
        </div>
      ) : loading || !data ? (
        <div aria-busy="true">
          <ProductGrid products={undefined} loading skeletons={8} />
        </div>
      ) : data.results.length > 0 ? (
        <>
          <div className="product-grid">
            {data.results.map((result) => (
              <ProductCard
                key={result.product.id}
                product={result.product}
                showAvailability
                extra={
                  <span className={`match-pill${result.score.exactName || result.score.relevance >= 0.85 ? ' is-top' : ''}`} title={matchDetails(result)}>
                    <Sparkles size={12} aria-hidden="true" /> {matchLabel(result)}
                  </span>
                }
              />
            ))}
          </div>
          <Pagination page={data.page} pages={data.pages} hrefFor={hrefFor} />
        </>
      ) : (
        <div className="empty-state cat-page__state">
          <span className="acc-empty__icon" aria-hidden="true">
            <PackageSearch size={28} />
          </span>
          {pastEnd ? (
            <>
              <strong>There are no more results on this page</strong>
              <Link to={hrefFor(1)} className="btn btn--primary">
                Go to the first page
              </Link>
            </>
          ) : filtered ? (
            <>
              <strong>Nothing matches “{q}” with these filters</strong>
              <p>Try removing a filter or widening the price range.</p>
              <button type="button" className="btn btn--primary" onClick={() => change({ category: null, brand: null, minPrice: null, maxPrice: null, inStock: null, hints: 'false' })}>
                Clear all filters
              </button>
            </>
          ) : (
            <>
              <strong>No products match “{q}”</strong>
              <p>Try describing what you need in other words, or with fewer details, like “running shoes” or “budget laptop”.</p>
              <Link to={keywordHref} className="btn btn--primary">
                Try keyword search
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}
