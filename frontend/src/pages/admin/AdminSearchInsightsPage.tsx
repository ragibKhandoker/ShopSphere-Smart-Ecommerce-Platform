import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import FailedSearchesSection from '../../components/seller/analytics/discovery/FailedSearchesSection.tsx';
import type { AnalyticsQuery } from '../../types/analytics.ts';
import { ANALYTICS_RANGES, queryFromParams } from '../../utils/sellerAnalytics.ts';

// /admin/search-insights: every failed search on ShopSphere (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Platform-wide search
// figures are for admins only; each seller sees just the searches related to their own shop. Queries and counts only,
// never who searched.
export default function AdminSearchInsightsPage() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params), [params]);
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;

  useEffect(() => {
    document.title = 'Search insights | ShopSphere admin';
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
          <p className="dash-head__eyebrow">Store admin · Search</p>
          <h2>Search insights</h2>
          <p>
            What shoppers searched for without finding anything, across the whole shop, for{' '}
            <strong>{(ANALYTICS_RANGES.find((r) => r.value === query.range)?.label ?? '').toLowerCase()}</strong>. Counted from shoppers who allowed analytics, in
            Bangladesh time.
          </p>
        </div>
      </header>
      <AnalyticsDateFilter value={query} onChange={setQuery} />
      <FailedSearchesSection query={query} queryKey={key} scope="platform" />
    </div>
  );
}
