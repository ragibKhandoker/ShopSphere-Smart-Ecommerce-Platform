import { ArrowLeft, Eye, Heart, LayoutDashboard, SearchX, Trophy } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import DiscoveryOverviewSection from '../../components/seller/analytics/discovery/DiscoveryOverviewSection.tsx';
import FailedSearchesSection from '../../components/seller/analytics/discovery/FailedSearchesSection.tsx';
import ProductViewsSection from '../../components/seller/analytics/discovery/ProductViewsSection.tsx';
import WishlistsSection from '../../components/seller/analytics/discovery/WishlistsSection.tsx';
import type { AnalyticsQuery } from '../../types/analytics.ts';
import { DISCOVERY_RANGES, queryFromParams } from '../../utils/sellerAnalytics.ts';

const JUMPS = [
  { href: '#overview', label: 'Overview', icon: LayoutDashboard },
  { href: '#failed-searches', label: 'Failed searches', icon: SearchX },
  { href: '#product-views', label: 'Most viewed', icon: Eye },
  { href: '#wishlists', label: 'Most wishlisted', icon: Heart },
];

// /seller/analytics/product-discovery: what shoppers look for and don't find, which products they look at, and which
// they save, for the period chosen at the top (kept in the URL and shared with the other analytics pages). Every
// section loads, fails and retries on its own and has its own filters. All figures are worked out on the server from
// real searches, views and wishlists of shoppers who allowed analytics; no shopper is ever named.
export default function SellerProductDiscovery() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params, DISCOVERY_RANGES), [params]);
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;
  const search = params.toString();

  useEffect(() => {
    document.title = 'Product discovery | Seller Center | ShopSphere';
  }, []);

  const setQuery = (next: AnalyticsQuery) => {
    const p = new URLSearchParams();
    p.set('range', next.range ?? '30d');
    if (next.range === 'custom' && next.from && next.to) {
      p.set('from', next.from);
      p.set('to', next.to);
    }
    setParams(p, { replace: true });
  };

  return (
    <div className="dash seller-analytics advanced-analytics performance-analytics product-discovery">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Seller Center · Store analytics</p>
          <h2>Product discovery</h2>
          <p>
            Searches that found nothing, your most viewed and most wishlisted products for{' '}
            <strong>{(DISCOVERY_RANGES.find((r) => r.value === query.range)?.label ?? '').toLowerCase()}</strong>
            {query.range !== 'all' && ', compared with the period before'}. From real shopper
            activity, in Bangladesh time; shoppers are never identified.
          </p>
        </div>
        <div className="aa-head-actions">
          <Link to={`/seller/analytics${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <ArrowLeft size={15} aria-hidden="true" /> Sales overview
          </Link>
          <Link to={`/seller/analytics/performance${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <Trophy size={15} aria-hidden="true" /> Product performance
          </Link>
        </div>
      </header>

      <AnalyticsDateFilter value={query} onChange={setQuery} ranges={DISCOVERY_RANGES} />

      <nav className="aa-jump" aria-label="Sections of this page">
        {JUMPS.map(({ href, label, icon: Icon }) => (
          <a
            key={href}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </a>
        ))}
      </nav>

      <DiscoveryOverviewSection query={query} queryKey={key} />
      <FailedSearchesSection query={query} queryKey={key} />
      <ProductViewsSection query={query} queryKey={key} />
      <WishlistsSection query={query} queryKey={key} />
    </div>
  );
}
