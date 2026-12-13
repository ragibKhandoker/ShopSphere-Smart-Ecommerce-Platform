import { PackageSearch, RefreshCw, SearchX, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { categoryApi } from '../api/categoryApi.ts';
import { ApiError } from '../api/client.ts';
import CategoryImage from '../components/category/CategoryImage.tsx';
import ProductFilters, { type FilterValues } from '../components/category/ProductFilters.tsx';
import Pagination from '../components/common/Pagination.tsx';
import ProductGrid from '../components/product/ProductGrid.jsx';
import useSeo from '../hooks/useSeo.ts';
import type { CategoryDetails, CategoryProducts } from '../types/category.ts';
import { categoryUrl, productCountText } from '../utils/categories.ts';
import { formatPrice } from '../utils/format.js';
import { fluidImg } from '../utils/image.js';

const PAGE_SIZE = 24;

const SORTS = [
  { value: '', label: 'Most popular', by: 'popularity', order: 'desc' },
  { value: 'newest', label: 'Newest arrivals', by: 'newest', order: 'desc' },
  { value: 'price-asc', label: 'Price: low to high', by: 'price', order: 'asc' },
  { value: 'price-desc', label: 'Price: high to low', by: 'price', order: 'desc' },
  { value: 'rating', label: 'Highest rated', by: 'rating', order: 'desc' },
] as const;

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
const isMissing = (err: unknown) => err instanceof ApiError && err.status === 404;

const readFilters = (p: URLSearchParams): FilterValues => ({
  minPrice: p.get('min') ?? '',
  maxPrice: p.get('max') ?? '',
  brand: p.getAll('brand'),
  rating: p.get('rating') ?? '',
  inStock: p.get('stock') === 'in',
});

const priceLabel = (min: string, max: string) => {
  if (!max) return `From ${formatPrice(Number(min))}`;
  if (!min) return `Up to ${formatPrice(Number(max))}`;
  return `${formatPrice(Number(min))} – ${formatPrice(Number(max))}`;
};

// /category/electronics, /category/electronics/mobiles…  The last part names the category; the
// parts before it are its parents. Filters, sorting and the page number live in the URL.
export default function CategoryPage() {
  const path = (useParams()['*'] ?? '').replace(/\/+$/, '');
  const slug = path.split('/').pop() ?? '';
  const { search } = useLocation();
  const [params, setParams] = useSearchParams();

  const [details, setDetails] = useState<CategoryDetails | null>(null);
  const [detailsError, setDetailsError] = useState<{ missing: boolean; message: string } | null>(null);
  const [products, setProducts] = useState<CategoryProducts | null>(null);
  const [loading, setLoading] = useState(true);
  const [productsError, setProductsError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const filterDialog = useRef<HTMLDialogElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const shownPage = useRef({ slug, page: params.get('page') });
  const retry = () => setAttempt((a) => a + 1);

  // Another category: never show the previous one's header, products or brands.
  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setProducts(null);
    setDetailsError(null);
    setFiltersOpen(false);
    categoryApi
      .bySlug(slug)
      .then((res) => !cancelled && setDetails(res))
      .catch((err) => !cancelled && setDetailsError({ missing: isMissing(err), message: errorText(err) }));
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  useEffect(() => {
    const p = new URLSearchParams(search);
    const sort = SORTS.find((s) => s.value === p.get('sort')) ?? SORTS[0];
    let cancelled = false;
    setLoading(true);
    setProductsError('');
    categoryApi
      .products(slug, {
        ...readFilters(p),
        page: Math.max(1, Math.floor(Number(p.get('page'))) || 1),
        limit: PAGE_SIZE,
        sortBy: sort.by,
        sortOrder: sort.order,
      })
      .then((res) => !cancelled && setProducts(res))
      .catch((err) => !cancelled && setProductsError(errorText(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [slug, search, attempt]);

  // Another page of products: start at its top, not down by the page numbers.
  const page = params.get('page');
  useEffect(() => {
    const before = shownPage.current;
    shownPage.current = { slug, page };
    if (before.slug === slug && before.page !== page) toolbar.current?.scrollIntoView({ block: 'start' });
  }, [slug, page]);

  // Phones and tablets: the filters open over the page.
  useEffect(() => {
    const dialog = filterDialog.current;
    if (!dialog) return;
    if (filtersOpen && !dialog.open) dialog.showModal();
    if (!filtersOpen && dialog.open) dialog.close();
  }, [filtersOpen]);

  const category = details?.category;
  useSeo({
    title: category ? category.seoTitle || `${category.name} | ShopSphere` : undefined,
    description: category
      ? category.seoDescription || category.description || `Shop ${category.name} at ShopSphere with fast delivery across Bangladesh.`
      : undefined,
    canonicalPath: category ? categoryUrl(category) : undefined,
  });

  const values = readFilters(params);

  const change = (changes: Partial<FilterValues> & { sort?: string }) => {
    const next = new URLSearchParams(params);
    const put = (key: string, value?: string) => {
      if (value === undefined) return;
      if (value) next.set(key, value);
      else next.delete(key);
    };
    put('min', changes.minPrice);
    put('max', changes.maxPrice);
    put('rating', changes.rating);
    put('sort', changes.sort);
    if (changes.inStock !== undefined) put('stock', changes.inStock ? 'in' : '');
    if (changes.brand) {
      next.delete('brand');
      for (const b of changes.brand) next.append('brand', b);
    }
    next.delete('page');
    setParams(next);
  };

  const clearAll = () => change({ minPrice: '', maxPrice: '', brand: [], rating: '', inStock: false });

  if (detailsError) {
    return (
      <div className="container cat-page">
        <div className="empty-state cat-page__state">
          <span className="acc-empty__icon" aria-hidden="true">
            {detailsError.missing ? <SearchX size={28} /> : <RefreshCw size={26} />}
          </span>
          <h1>{detailsError.missing ? 'Category not found' : 'Couldn’t open this category'}</h1>
          <p>{detailsError.missing ? 'It may have been renamed or removed. Pick another from the menu, or browse everything.' : detailsError.message}</p>
          {detailsError.missing ? (
            <Link to="/shop" className="btn btn--primary">
              Browse all products
            </Link>
          ) : (
            <button type="button" className="btn btn--primary" onClick={retry}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  // /category/mobiles, or a category that has moved: one address per category.
  if (category && category.slug === slug && path !== category.path) {
    return <Navigate to={`${categoryUrl(category)}${search}`} replace />;
  }

  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (values.minPrice || values.maxPrice) {
    chips.push({ key: 'price', label: priceLabel(values.minPrice, values.maxPrice), clear: () => change({ minPrice: '', maxPrice: '' }) });
  }
  if (values.inStock) chips.push({ key: 'stock', label: 'In stock', clear: () => change({ inStock: false }) });
  for (const b of values.brand) {
    chips.push({ key: `brand-${b}`, label: b, clear: () => change({ brand: values.brand.filter((x) => x !== b) }) });
  }
  if (values.rating) chips.push({ key: 'rating', label: `${values.rating}★ and up`, clear: () => change({ rating: '' }) });

  const filters = <ProductFilters values={values} facets={products?.facets} onChange={change} />;
  const hrefFor = (page: number) => {
    const next = new URLSearchParams(params);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    const query = next.toString();
    return `/category/${path}${query ? `?${query}` : ''}`;
  };
  // A page number past the end (an old link, or products removed since).
  const pastEnd = Boolean(products && products.total > 0 && products.products.length === 0);

  return (
    <div className="container cat-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        {details?.breadcrumbs.map((b, i, all) => [
          <span key={`${b.id}-sep`} aria-hidden="true">
            /
          </span>,
          i === all.length - 1 ? (
            <span key={b.id} aria-current="page">
              {b.name}
            </span>
          ) : (
            <Link key={b.id} to={categoryUrl(b)}>
              {b.name}
            </Link>
          ),
        ])}
      </nav>

      {category ? (
        <header className={`cat-hero ${category.image ? '' : 'cat-hero--plain'}`}>
          {category.image && <img {...fluidImg(category.image, [480, 800, 1200], '(max-width: 760px) 100vw, 600px')} alt="" fetchPriority="high" />}
          <div className="cat-hero__text">
            <h1>{category.name}</h1>
            {category.description && <p>{category.description}</p>}
            <small>{productCountText(category.productCount)}</small>
          </div>
        </header>
      ) : (
        <div className="cat-hero skeleton" aria-busy="true" aria-label="Loading category" />
      )}

      {details && details.children.length > 0 && (
        <section className="cat-subs" aria-labelledby="cat-subs-title">
          <h2 id="cat-subs-title">Shop by type</h2>
          <ul>
            {details.children.map((c) => (
              <li key={c.id}>
                <Link to={categoryUrl(c)} className="cat-sub">
                  <CategoryImage image={c.image} size={76} />
                  <span>
                    <strong>{c.name}</strong>
                    <small>{productCountText(c.productCount)}</small>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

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
          {filters}
        </aside>

        <section className="shop__main" aria-label="Products">
          <div className="cat-toolbar" ref={toolbar}>
            <p aria-live="polite">
              {products ? (
                <>
                  <strong>{productCountText(products.total)}</strong>
                  {chips.length > 0 && (products.total === 1 ? ' matches your filters' : ' match your filters')}
                </>
              ) : (
                !productsError && 'Loading products…'
              )}
            </p>
            <button type="button" className="btn btn--ghost btn--sm cat-toolbar__filter" onClick={() => setFiltersOpen(true)}>
              <SlidersHorizontal size={15} aria-hidden="true" /> Filters{chips.length > 0 && ` (${chips.length})`}
            </button>
            <label className="shop__sort">
              <span>Sort by</span>
              <select value={params.get('sort') ?? ''} onChange={(e) => change({ sort: e.target.value })}>
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {chips.length > 0 && (
            <ul className="filter-chips" aria-label="Chosen filters">
              {chips.map((c) => (
                <li key={c.key}>
                  <button type="button" onClick={c.clear} aria-label={`Remove filter: ${c.label}`}>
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

          {productsError ? (
            <div className="empty-state empty-state--error">
              <strong>Couldn’t load the products</strong>
              <span>{productsError}</span>
              <button type="button" className="btn btn--ghost" onClick={chips.length ? clearAll : retry}>
                {chips.length ? 'Clear filters and try again' : 'Try again'}
              </button>
            </div>
          ) : products && !loading && products.products.length === 0 ? (
            <div className="empty-state cat-page__state">
              <span className="acc-empty__icon" aria-hidden="true">
                <PackageSearch size={28} />
              </span>
              <strong>{pastEnd ? 'There are no more products on this page' : chips.length ? 'No products match your filters' : 'No products here yet'}</strong>
              {pastEnd ? (
                <Link to={hrefFor(1)} className="btn btn--primary">
                  Go to the first page
                </Link>
              ) : chips.length ? (
                <>
                  <p>Try removing a filter or widening the price range.</p>
                  <button type="button" className="btn btn--primary" onClick={clearAll}>
                    Clear all filters
                  </button>
                </>
              ) : (
                <>
                  <p>New products are added often. Have a look at the rest of the store meanwhile.</p>
                  <Link to="/shop" className="btn btn--primary">
                    Browse all products
                  </Link>
                </>
              )}
            </div>
          ) : (
            <div className={`cat-page__grid ${loading && products ? 'is-loading' : ''}`} aria-busy={loading}>
              <ProductGrid products={products?.products} loading={!products} showAvailability />
              {products && <Pagination page={products.page} pages={products.pages} hrefFor={hrefFor} />}
            </div>
          )}
        </section>
      </div>

      <dialog
        ref={filterDialog}
        className="filter-sheet"
        aria-labelledby="filter-sheet-title"
        onClose={() => setFiltersOpen(false)}
        onClick={(e) => e.target === e.currentTarget && setFiltersOpen(false)}
      >
        {filtersOpen && (
          <div className="filter-sheet__box">
            <header>
              <h2 id="filter-sheet-title">Filters</h2>
              <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters">
                <X size={20} />
              </button>
            </header>
            <div className="filter-sheet__body">{filters}</div>
            <footer>
              <button type="button" className="btn btn--ghost" onClick={clearAll} disabled={!chips.length}>
                Clear all
              </button>
              <button type="button" className="btn btn--primary" onClick={() => setFiltersOpen(false)}>
                Show {productCountText(products?.total ?? 0)}
              </button>
            </footer>
          </div>
        )}
      </dialog>
    </div>
  );
}
