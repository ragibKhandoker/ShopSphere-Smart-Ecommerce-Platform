import { RefreshCw, SearchX } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { brandSeo, notFoundSeo } from '../../seo/pages.mjs';
import { brandApi } from '../api/brandApi.ts';
import { ApiError } from '../api/client.ts';
import BrandHeader, { BrandHeaderSkeleton } from '../components/brand/BrandHeader.tsx';
import ProductBrowser from '../components/filters/ProductBrowser.tsx';
import { site } from '../config/seo.ts';
import { useCategories } from '../context/CategoryContext.tsx';
import useListedProducts from '../hooks/useListedProducts.ts';
import useSeo from '../hooks/useSeo.ts';
import type { Brand } from '../types/brand.ts';
import type { ProductListQuery } from '../types/filters.ts';
import { brandUrl } from '../utils/brands.ts';

const PAGE_SIZE = 12;

// /brand/:slug: a brand and all its products. Filters, sorting and the page number live in the URL.
export default function BrandPage() {
  const { slug: typed = '' } = useParams();
  const slug = typed.toLowerCase();
  const { search } = useLocation();
  const { categories } = useCategories();
  const [brand, setBrand] = useState<Brand | null>(null);
  const [error, setError] = useState<{ missing: boolean; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [load, listed] = useListedProducts(useCallback((query: ProductListQuery) => brandApi.products(slug, query), [slug]));

  // Another brand: never show the previous one's header.
  useEffect(() => {
    let cancelled = false;
    setBrand(null);
    setError(null);
    brandApi
      .bySlug(slug)
      .then((res) => !cancelled && setBrand(res.brand))
      .catch(
        (err) =>
          !cancelled &&
          setError({
            missing: err instanceof ApiError && err.status === 404,
            message: err instanceof Error ? err.message : 'Something went wrong. Please try again.',
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  useSeo(brand ? brandSeo(site, brand, new URLSearchParams(search), listed) : error?.missing ? notFoundSeo(site, 'Brand') : null);

  // One address per brand, also when it was typed in capitals.
  if (typed !== slug) return <Navigate to={`${brandUrl(slug)}${search}`} replace />;

  if (error) {
    return (
      <div className="container cat-page">
        <div className="empty-state cat-page__state">
          <span className="acc-empty__icon" aria-hidden="true">
            {error.missing ? <SearchX size={28} /> : <RefreshCw size={26} />}
          </span>
          <h1>{error.missing ? 'Brand not found' : 'Couldn’t open this brand'}</h1>
          <p>{error.missing ? 'We don’t have a brand at this address. It may have been renamed or removed.' : error.message}</p>
          {error.missing ? (
            <Link to="/brands" className="btn btn--primary">
              See all brands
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

  return (
    <div className="container cat-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/brands">Brands</Link>
        {brand && (
          <>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{brand.name}</span>
          </>
        )}
      </nav>

      {brand ? <BrandHeader key={brand.id} brand={brand} /> : <BrandHeaderSkeleton />}

      <ProductBrowser
        key={slug}
        load={load}
        categories={categories}
        pageSize={PAGE_SIZE}
        usualOrder="Featured"
        hideBrands
        empty={
          <>
            <strong>No products here yet</strong>
            <p>{brand?.name ?? 'This brand'}’s products will show up here as soon as they’re added.</p>
            <Link to="/brands" className="btn btn--primary">
              Browse other brands
            </Link>
          </>
        }
      />
    </div>
  );
}
