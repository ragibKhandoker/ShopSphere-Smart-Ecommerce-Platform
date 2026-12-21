import { ArrowLeft, Clock, Layers, MapPin, Telescope, Trophy, Users } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import BusyHoursSection from '../../components/seller/analytics/advanced/BusyHoursSection.tsx';
import CategorySection from '../../components/seller/analytics/advanced/CategorySection.tsx';
import CustomerGrowthSection from '../../components/seller/analytics/advanced/CustomerGrowthSection.tsx';
import LocationsSection from '../../components/seller/analytics/advanced/LocationsSection.tsx';
import type { AnalyticsQuery } from '../../types/analytics.ts';
import { ANALYTICS_RANGES, queryFromParams } from '../../utils/sellerAnalytics.ts';

const JUMPS = [
  { href: '#categories', label: 'Categories', icon: Layers },
  { href: '#busy-hours', label: 'Busy hours', icon: Clock },
  { href: '#locations', label: 'Locations', icon: MapPin },
  { href: '#customers', label: 'Customers', icon: Users },
];

// /seller/analytics/advanced: categories, busy hours, order locations and customer growth of the shop, for the period
// chosen at the top (kept in the URL, shared with /seller/analytics). Each section loads, fails and retries on its own,
// and can have filters of its own. Every number is worked out on the server from the shop's own orders.
export default function SellerAdvancedAnalytics() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params), [params]);
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;
  const search = params.toString();

  useEffect(() => {
    document.title = 'Advanced analytics | Seller Center | ShopSphere';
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
    <div className="dash seller-analytics advanced-analytics">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Seller Center · Store analytics</p>
          <h2>Advanced analytics</h2>
          <p>
            Your categories, busiest hours, where orders go and how your customers grow, for{' '}
            <strong>{(ANALYTICS_RANGES.find((r) => r.value === query.range)?.label ?? '').toLowerCase()}</strong>. Worked out from your real orders, in Bangladesh
            time.
          </p>
        </div>
        <div className="aa-head-actions">
          <Link to={`/seller/analytics${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <ArrowLeft size={15} aria-hidden="true" /> Sales overview
          </Link>
          <Link to={`/seller/analytics/performance${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <Trophy size={15} aria-hidden="true" /> Product performance
          </Link>
          <Link to={`/seller/analytics/product-discovery${search ? `?${search}` : ''}`} className="btn btn--ghost btn--sm">
            <Telescope size={15} aria-hidden="true" /> Product discovery
          </Link>
        </div>
      </header>

      <AnalyticsDateFilter value={query} onChange={setQuery} />

      <nav className="aa-jump" aria-label="Sections of this page">
        {JUMPS.map(({ href, label, icon: Icon }) => (
          <a key={href} href={href} onClick={(e) => {
            e.preventDefault();
            document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}>
            <Icon size={15} aria-hidden="true" /> {label}
          </a>
        ))}
      </nav>

      <CategorySection query={query} queryKey={key} />
      <BusyHoursSection query={query} queryKey={key} />
      <LocationsSection query={query} queryKey={key} />
      <CustomerGrowthSection query={query} queryKey={key} />
    </div>
  );
}
