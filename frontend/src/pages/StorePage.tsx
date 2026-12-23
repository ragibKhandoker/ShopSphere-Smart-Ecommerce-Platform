import { AlertCircle, Store } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { notFoundSeo, storeSeo } from '../../seo/pages.mjs';
import { storeApi } from '../api/storeApi.ts';
import StoreAbout from '../components/store/StoreAbout.tsx';
import StoreActions from '../components/store/StoreActions.tsx';
import StoreCategories from '../components/store/StoreCategories.tsx';
import StoreHeader from '../components/store/StoreHeader.tsx';
import StoreProducts from '../components/store/StoreProducts.tsx';
import StoreReviews from '../components/store/StoreReviews.tsx';
import StoreStats from '../components/store/StoreStats.tsx';
import StoreTabs from '../components/store/StoreTabs.tsx';
import { site } from '../config/seo.ts';
import useApi from '../hooks/useApi.js';
import useSeo from '../hooks/useSeo.ts';
import useStore from '../hooks/useStore.ts';
import type { PublicStore } from '../types/store.ts';
import { readTab, storeUrl } from '../utils/stores.ts';

// /store/:slug: a seller's public store.
export default function StorePage() {
  const { slug = '' } = useParams();
  const { search } = useLocation();
  const { store, loading, missing, error, retry } = useStore(slug);
  useSeo(missing ? notFoundSeo(site, 'Store') : null);

  if (loading) return <StoreSkeleton />;
  if (!store) {
    return (
      <div className="container empty-state store-missing">
        <span className="acc-empty__icon" aria-hidden="true">
          {missing ? <Store size={28} /> : <AlertCircle size={28} />}
        </span>
        <h1>{missing ? 'Store not found' : 'Couldn’t load this store'}</h1>
        <p>{missing ? 'This store may have closed, or the link is incorrect.' : error}</p>
        {missing ? (
          <Link to="/shop" className="btn btn--primary">
            Browse all products
          </Link>
        ) : (
          <button type="button" className="btn btn--primary" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    );
  }
  // An address the store had before, or one typed in capitals.
  if (store.slug !== slug) return <Navigate to={`${storeUrl(store.slug)}${search}`} replace />;
  return <StoreView key={store.slug} store={store} />;
}

function StoreView({ store }: { store: PublicStore }) {
  const [params] = useSearchParams();
  const tab = readTab(params);
  const [attempt, setAttempt] = useState(0);
  const { data, error } = useApi(() => storeApi.stats(store.slug), [store.slug, attempt]);
  // Newer than the statistics: the answer to following or unfollowing.
  const [followers, setFollowers] = useState<number | null>(null);
  const stats = data && { ...data.stats, followers: followers ?? data.stats.followers };

  useSeo(storeSeo(site, store, params));

  return (
    <div className="container store">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{store.shopName}</span>
      </nav>

      <StoreHeader store={store} actions={<StoreActions store={store} onFollowers={setFollowers} />} />
      <StoreStats stats={stats} error={error} onRetry={() => setAttempt((n) => n + 1)} />
      <StoreTabs slug={store.slug} open={tab} counts={{ products: stats?.products, reviews: stats?.reviews }} />

      {tab === 'products' && <StoreProducts store={store} />}
      {tab === 'categories' && <StoreCategories slug={store.slug} />}
      {tab === 'reviews' && <StoreReviews slug={store.slug} />}
      {tab === 'about' && <StoreAbout store={store} />}
    </div>
  );
}

function StoreSkeleton() {
  return (
    <div className="container store" aria-busy="true" aria-label="Loading store">
      <div className="store-head">
        <div className="store-head__banner skeleton" />
        <div className="store-head__body">
          <span className="store-logo store-head__logo skeleton" style={{ width: 104, height: 104 }} />
          <div className="store-head__text">
            <span className="skeleton skeleton--line" style={{ width: 220, height: 24 }} />
            <span className="skeleton skeleton--line" style={{ width: '60%' }} />
          </div>
        </div>
      </div>
      <StoreStats stats={null} />
    </div>
  );
}
