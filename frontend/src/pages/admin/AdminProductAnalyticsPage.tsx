import { Eye, Heart, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import AnalyticsDateFilter from '../../components/seller/analytics/AnalyticsDateFilter.tsx';
import DiscoveryOverviewSection from '../../components/seller/analytics/discovery/DiscoveryOverviewSection.tsx';
import FailedSearchesSection from '../../components/seller/analytics/discovery/FailedSearchesSection.tsx';
import ProductViewsSection from '../../components/seller/analytics/discovery/ProductViewsSection.tsx';
import WishlistsSection from '../../components/seller/analytics/discovery/WishlistsSection.tsx';
import type { AnalyticsQuery } from '../../types/analytics.ts';
import { DISCOVERY_RANGES, queryFromParams } from '../../utils/sellerAnalytics.ts';

const TABS = [
  { id: 'searches', label: 'Failed searches', icon: SearchX },
  { id: 'views', label: 'Most viewed', icon: Eye },
  { id: 'wishlists', label: 'Most wishlisted', icon: Heart },
] as const;
type Tab = (typeof TABS)[number]['id'];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);

// /admin/product-analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): what shoppers search for and can't find, which
// products they look at and which they save, across every shop. The period and the tab are kept in the URL, so a view
// can be shared or bookmarked. Every figure comes from the server (real searches, views and wishlist events); the
// platform-wide endpoints are for admins only, sellers see their own shop at /seller/analytics/product-discovery.
export default function AdminProductAnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromParams(params, DISCOVERY_RANGES), [params]);
  const tab: Tab = isTab(params.get('tab')) ? (params.get('tab') as Tab) : 'searches';
  const key = `${query.range}|${query.from ?? ''}|${query.to ?? ''}`;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    document.title = 'Product analytics | ShopSphere admin';
  }, []);

  const write = (next: AnalyticsQuery, nextTab: Tab) => {
    const p = new URLSearchParams();
    p.set('range', next.range ?? '30d');
    if (next.range === 'custom' && next.from && next.to) {
      p.set('from', next.from);
      p.set('to', next.to);
    }
    if (nextTab !== 'searches') p.set('tab', nextTab);
    setParams(p, { replace: true });
  };

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + step + TABS.length) % TABS.length;
    write(query, TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  const label = (DISCOVERY_RANGES.find((r) => r.value === query.range)?.label ?? '').toLowerCase();

  return (
    <div className="dash seller-analytics advanced-analytics performance-analytics product-discovery">
      <header className="dash-head">
        <div className="dash-head__text">
          <p className="dash-head__eyebrow">Store admin · Analytics</p>
          <h2>Product analytics</h2>
          <p>
            What shoppers searched for without finding anything, the most viewed and the most wishlisted products across every shop, for <strong>{label}</strong>
            {query.range !== 'all' && ', compared with the period before'}. From real shopper activity, in Bangladesh time; shoppers are never identified.
          </p>
        </div>
      </header>

      <AnalyticsDateFilter value={query} onChange={(next) => write(next, tab)} ranges={DISCOVERY_RANGES} />

      <DiscoveryOverviewSection query={query} queryKey={key} scope="platform" />

      <div className="admin-filters pa-tabs" role="tablist" aria-label="Product analytics sections">
        {TABS.map(({ id, label: text, icon: Icon }, i) => (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`pa-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`pa-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={tab === id ? 'is-active' : ''}
            onClick={() => write(query, id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <Icon size={15} aria-hidden="true" /> {text}
          </button>
        ))}
      </div>

      {/* Only the open tab is mounted, so it alone loads: no requests for sections nobody looks at. */}
      <div role="tabpanel" id={`pa-panel-${tab}`} aria-labelledby={`pa-tab-${tab}`}>
        {tab === 'searches' && <FailedSearchesSection query={query} queryKey={key} scope="platform" />}
        {tab === 'views' && <ProductViewsSection query={query} queryKey={key} scope="platform" />}
        {tab === 'wishlists' && <WishlistsSection query={query} queryKey={key} scope="platform" />}
      </div>
    </div>
  );
}
