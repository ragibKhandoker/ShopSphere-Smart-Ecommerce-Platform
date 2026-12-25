import { RefreshCw, SearchX } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { categorySeo, notFoundSeo } from '../../seo/pages.mjs';
import { categoryApi } from '../api/categoryApi.ts';
import { ApiError } from '../api/client.ts';
import CategoryImage from '../components/category/CategoryImage.tsx';
import ProductBrowser from '../components/filters/ProductBrowser.tsx';
import { site } from '../config/seo.ts';
import { useCategories } from '../context/CategoryContext.tsx';
import useListedProducts from '../hooks/useListedProducts.ts';
import useSeo from '../hooks/useSeo.ts';
import type { CategoryDetails } from '../types/category.ts';
import type { ProductListQuery } from '../types/filters.ts';
import { categoryUrl, productCountText } from '../utils/categories.ts';
import { fluidImg } from '../utils/image.js';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
const isMissing = (err: unknown) => err instanceof ApiError && err.status === 404;

// /category/electronics, /category/electronics/mobiles…  The last part names the category; the
// parts before it are its parents. Filters, sorting and the page number live in the URL.
export default function CategoryPage() {
  const path = (useParams()['*'] ?? '').replace(/\/+$/, '');
  const slug = (path.split('/').pop() ?? '').toLowerCase();
  const { search } = useLocation();
  const { categories } = useCategories();

  const [details, setDetails] = useState<CategoryDetails | null>(null);
  const [detailsError, setDetailsError] = useState<{ missing: boolean; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [load, listed] = useListedProducts(useCallback((query: ProductListQuery) => categoryApi.products(slug, query), [slug]));

  // Another category: never show the previous one's header.
  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setDetailsError(null);
    categoryApi
      .bySlug(slug)
      .then((res) => !cancelled && setDetails(res))
      .catch((err) => !cancelled && setDetailsError({ missing: isMissing(err), message: errorText(err) }));
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  const category = details?.category;
  useSeo(details ? categorySeo(site, details, new URLSearchParams(search), listed) : detailsError?.missing ? notFoundSeo(site, 'Category') : null);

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
            <button type="button" className="btn btn--primary" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  // /category/mobiles, capital letters, or a category that has moved: one address per category.
  if (category && category.slug === slug && path !== category.path) {
    return <Navigate to={`${categoryUrl(category)}${search}`} replace />;
  }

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

      <ProductBrowser
        key={slug}
        load={load}
        categories={categories.find((c) => c.slug === slug)?.children ?? []}
        empty={
          <>
            <strong>No products here yet</strong>
            <p>New products are added often. Have a look at the rest of the store meanwhile.</p>
            <Link to="/shop" className="btn btn--primary">
              Browse all products
            </Link>
          </>
        }
      />
    </div>
  );
}
