import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { ShelfPageResponse } from '@shopsphere/shared';
import { homepageApi } from '../api/homepageApi.ts';
import Pagination from '../components/common/Pagination.tsx';
import ProductCard from '../components/product/ProductCard.tsx';
import DealCountdown from '../components/shelves/DealCountdown.tsx';
import ShelfEmptyState from '../components/shelves/ShelfEmptyState.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import useNow from '../hooks/useNow.ts';
import useSeo from '../hooks/useSeo.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { dealEnd, runningDeals, shelfBySlug } from '../utils/homepage.ts';
import { readPage } from '../utils/productFilters.ts';
import NotFoundPage from './NotFoundPage.jsx';

const PER_PAGE = 24;

interface Loaded {
  key: string;
  data?: ShelfPageResponse;
  clockOffset: number;
  error?: string;
}

// View All for a homepage shelf the shop's filters can't show: Trending, Best Sellers and For You
// (the others link to the shop). GET /api/v1/homepage/:slug, a page at a time, the page in the URL.
export default function CollectionPage() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const page = readPage(params);
  const config = shelfBySlug(slug);
  const { user, initializing } = useAuth();
  const who: string | null = user?.id ?? null;
  const key = `${slug}|${page}|${who}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const now = useNow();
  useSeo({ title: config ? `${config.title} | ShopSphere` : undefined, description: config?.subtitle() });

  useEffect(() => {
    if (!config || initializing) return;
    let cancelled = false;
    const asked = Date.now();
    homepageApi
      .shelf(config.slug, { page, limit: PER_PAGE })
      .then((data) => {
        if (cancelled) return;
        const offset = Date.parse(data.serverTime) - (asked + Date.now()) / 2;
        setLoaded({ key, data, clockOffset: Number.isFinite(offset) ? offset : 0 });
      })
      .catch((err) => !cancelled && setLoaded({ key, clockOffset: 0, error: readApiError(err).message }));
    return () => {
      cancelled = true;
    };
    // `key` covers slug, page and account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, initializing, attempt]);

  // A new page of the list starts at the top. (A block body: scrollTo may return a promise, which React would take for a clean-up.)
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug, page]);

  if (!config) return <NotFoundPage />;
  const current = loaded?.key === key ? loaded : null;
  const data = current?.data;
  const serverNow = now + (current?.clockOffset ?? 0);
  const products = data ? (config.key === 'flashDeals' ? runningDeals(data.products, serverNow) : data.products) : [];
  const Icon = config.icon;
  const first = data ? (data.page - 1) * PER_PAGE : 0;

  return (
    <div className="container collection">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{config.title}</span>
      </nav>

      <header className="collection__head">
        <span className="collection__icon" aria-hidden="true">
          <Icon size={22} />
        </span>
        <div>
          <h1 className="shop__title">{config.title}</h1>
          <p className="shelf__subtitle">{config.subtitle(data ? { ...data, total: data.total } : undefined)}</p>
        </div>
        {data && data.total > 0 && (
          <span className="collection__count">
            {data.total.toLocaleString('en-IN')} {data.total === 1 ? 'product' : 'products'}
          </span>
        )}
      </header>

      {!current ? (
        <div className="product-grid" aria-busy="true" aria-label="Loading products">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="product-card product-card--skeleton" aria-hidden="true">
              <div className="product-card__media skeleton" />
              <div className="product-card__body">
                <span className="skeleton skeleton--line" style={{ width: '40%' }} />
                <span className="skeleton skeleton--line" />
                <span className="skeleton skeleton--line" style={{ width: '60%' }} />
              </div>
            </div>
          ))}
        </div>
      ) : current.error || !data ? (
        <ShelfEmptyState
          icon={AlertTriangle}
          title={`Couldn’t load ${config.title}`}
          text={current.error || 'Please try again.'}
          onRetry={() => {
            setLoaded(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : !products.length ? (
        <ShelfEmptyState icon={Icon} title={config.empty.title} text={config.empty.text} link={{ to: '/shop', label: 'Browse the shop' }} />
      ) : (
        <>
          <div className="product-grid">
            {products.map((product, i) => {
              const end = config.key === 'flashDeals' ? dealEnd(product) : null;
              const shelf = { ...data, key: config.key };
              return (
                <ProductCard
                  key={product.id}
                  product={product}
                  showStock={config.showStock}
                  badge={config.badge ? config.badge(product, first + i, { ...shelf, scores: [...Array(first), ...(data.scores ?? [])] }) : null}
                  extra={end !== null ? <DealCountdown endsAt={end} serverNow={serverNow} /> : null}
                />
              );
            })}
          </div>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => (p > 1 ? `/collections/${config.slug}?page=${p}` : `/collections/${config.slug}`)} />
        </>
      )}
    </div>
  );
}
