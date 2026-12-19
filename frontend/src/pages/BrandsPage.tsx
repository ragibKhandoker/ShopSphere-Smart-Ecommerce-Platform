import { BadgeCheck, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { brandApi } from '../api/brandApi.ts';
import BrandCard, { BrandCardSkeleton } from '../components/brand/BrandCard.tsx';
import Pagination from '../components/common/Pagination.tsx';
import useApi from '../hooks/useApi.js';
import useSeo from '../hooks/useSeo.ts';

const PAGE_SIZE = 24;
const SEARCH_DELAY = 300;

// /brands?q=&page=: every brand with a page of its own.
export default function BrandsPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim().slice(0, 40);
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const [text, setText] = useState(q);
  const [attempt, setAttempt] = useState(0);
  const { data, loading, error } = useApi(() => brandApi.list({ search: q, page, limit: PAGE_SIZE }), [q, page, attempt]);

  useSeo({
    title: 'All Brands - Shop by Brand | ShopSphere',
    description: 'Browse every brand at ShopSphere and shop their latest products, offers and deals with fast delivery across Bangladesh.',
    canonicalPath: '/brands',
  });

  // Back and forward change the address: show its search in the box.
  const searched = useRef(q);
  useEffect(() => {
    if (q !== searched.current) setText(q);
    searched.current = q;
  }, [q]);

  // Typing searches after a short pause.
  useEffect(() => {
    const wanted = text.trim();
    if (wanted === searched.current) return;
    const timer = setTimeout(() => {
      searched.current = wanted;
      setParams(wanted ? { q: wanted } : {}, { replace: true });
    }, SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [text, setParams]);

  const top = useRef<HTMLElement>(null);
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current !== page) top.current?.scrollIntoView({ block: 'start' });
    shownPage.current = page;
  }, [page]);

  const hrefFor = (to: number) => {
    const query = new URLSearchParams({ ...(q && { q }), ...(to > 1 && { page: String(to) }) }).toString();
    return `/brands${query ? `?${query}` : ''}`;
  };

  return (
    <div className="container cat-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">Brands</span>
      </nav>

      <header className="brands-page__head" ref={top}>
        <div>
          <h1 className="shop__title">All brands</h1>
          <p aria-live="polite">
            {loading && 'Loading brands…'}
            {!loading && data && `${data.total.toLocaleString('en-IN')} ${data.total === 1 ? 'brand' : 'brands'}${q ? ` matching “${q}”` : ''}`}
          </p>
        </div>
        <div className="store-search" role="search">
          <Search size={18} aria-hidden="true" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search brands" aria-label="Search brands" maxLength={40} />
          {text && (
            <button type="button" className="store-search__clear" onClick={() => setText('')} aria-label="Clear search">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div className="empty-state empty-state--error">
          <strong>Couldn’t load the brands</strong>
          <span>{error}</span>
          <button type="button" className="btn btn--ghost" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </button>
        </div>
      ) : loading || !data ? (
        <div className="brand-grid" aria-busy="true">
          {Array.from({ length: Math.max(5, data?.brands.length ?? 10) }, (_, i) => (
            <BrandCardSkeleton key={i} />
          ))}
        </div>
      ) : data.brands.length > 0 ? (
        <>
          <div className="brand-grid">
            {data.brands.map((b) => (
              <BrandCard key={b.id} brand={b} />
            ))}
          </div>
          <Pagination page={data.page} pages={data.pages} hrefFor={hrefFor} />
        </>
      ) : (
        <div className="empty-state cat-page__state">
          <span className="acc-empty__icon" aria-hidden="true">
            <BadgeCheck size={28} />
          </span>
          {data.total > 0 ? (
            <>
              <strong>There are no more brands on this page</strong>
              <Link to={hrefFor(1)} className="btn btn--primary">
                Go to the first page
              </Link>
            </>
          ) : q ? (
            <>
              <strong>No brand matches “{q}”</strong>
              <p>Check the spelling, or search for the product itself.</p>
              <Link to={`/shop?q=${encodeURIComponent(q)}`} className="btn btn--primary">
                Search products for “{q}”
              </Link>
            </>
          ) : (
            <>
              <strong>No brands yet</strong>
              <p>Meanwhile, have a look at everything in the store.</p>
              <Link to="/shop" className="btn btn--primary">
                Browse all products
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}
