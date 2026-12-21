import { ArrowLeft, BadgePercent, ChartScatter, CircleX, Medal, Telescope, Trophy, Undo2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import BestSellersSection from '../../components/seller/analytics/performance/BestSellersSection.tsx';
import CancellationsSection from '../../components/seller/analytics/performance/CancellationsSection.tsx';
import PromotionsSection from '../../components/seller/analytics/performance/PromotionsSection.tsx';
import ReturnsSection from '../../components/seller/analytics/performance/ReturnsSection.tsx';
import TopSellersSection from '../../components/seller/analytics/performance/TopSellersSection.tsx';
import type { AnalyticsQuery } from '../../types/analytics.ts';
import { ANALYTICS_RANGES, queryFromParams } from '../../utils/sellerAnalytics.ts';

const JUMPS = [
  { href: '#best-sellers', label: 'Best sellers', icon: Trophy },
  { href: '#top-sellers', label: 'Top performers', icon: Medal },
  { href: '#cancellations', label: 'Cancellations', icon: CircleX },
  { href: '#returns', label: 'Returns', icon: Undo2 },
  { href: '#promotions', label: 'Promotions', icon: BadgePercent },
];

// /seller/analytics/performance: best and top sellers, cancellation rate, return rate and promotions of the shop, for
// the period chosen at the top (kept in the URL and shared with the other analytics pages). Each section loads, fails
// and retries on its own and has its own filters. Every number is worked out on the server from the shop's real orders.
export default function SellerPerformanceAnalytics() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params), [params]);
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;
  const search = params.toString();

  useEffect(() => {
    document.title = 'Product performance | Seller Center | ShopSphere';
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
    <div className="dash seller-analytics advanced-analytics performance-analytics">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Seller Center · Store analytics</p>
          <h2>Product performance</h2>
          <p>
            Your best and top sellers, cancellations, returns and promotions for{' '}
            <strong>{(ANALYTICS_RANGES.find((r) => r.value === query.range)?.label ?? '').toLowerCase()}</strong>, compared with the period before. Worked out from your
            real orders, in Bangladesh time.
          </p>
        </div>
        <div className="aa-head-actions">
          <Link to={`/seller/analytics${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <ArrowLeft size={15} aria-hidden="true" /> Sales overview
          </Link>
          <Link to={`/seller/analytics/advanced${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <ChartScatter size={15} aria-hidden="true" /> Advanced analytics
          </Link>
          <Link to={`/seller/analytics/product-discovery${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <Telescope size={15} aria-hidden="true" /> Product discovery
          </Link>
        </div>
      </header>

      <AnalyticsDateFilter value={query} onChange={setQuery} />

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

      <BestSellersSection query={query} queryKey={key} />
      <TopSellersSection query={query} queryKey={key} />
      <CancellationsSection query={query} queryKey={key} />
      <ReturnsSection query={query} queryKey={key} />
      <PromotionsSection query={query} queryKey={key} />
    </div>
  );
}
