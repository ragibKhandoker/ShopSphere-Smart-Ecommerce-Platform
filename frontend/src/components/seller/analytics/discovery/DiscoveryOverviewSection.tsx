import { Eye, Heart, HeartPlus, ListX, Search, SearchX } from 'lucide-react';
import { adminApi } from '../../../../api/adminApi.ts';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery } from '../../../../types/analytics.ts';
import type { DiscoveryOverview, DiscoveryScope } from '../../../../types/discovery.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { rateText } from '../../../../utils/performanceAnalytics.ts';
import { comparable } from '../../../../utils/productDiscovery.ts';
import { formatDayRange } from '../../../../utils/sellerAnalytics.ts';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import { Delta, Kpi, KpiSkeletons } from '../performance/PerformanceCharts.tsx';
import DiscoveryInsights from './DiscoveryInsights.tsx';

// Section A: the four headline figures of product discovery, and the findings that stand out most across the page.
// For a shop: its related searches, failed rate, views and wishlists. For admins (scope 'platform'): failed searches,
// different failed queries, product views and wishlist additions across every shop. Each change compares with the
// period just before; all time has none, so no change is shown.
export default function DiscoveryOverviewSection({ query, queryKey, scope = 'shop' }: { query: AnalyticsQuery; queryKey: string; scope?: DiscoveryScope }) {
  const platform = scope === 'platform';
  const compare = comparable(query);
  const load = platform ? adminApi.productOverview : sellerAnalyticsApi.discoveryOverview;
  const section = useSection<DiscoveryOverview>(() => load(query).then((r) => r.analytics), `${scope}|${queryKey}`);
  const o = section.data;
  const vs = o ? `vs ${formatDayRange(o.period.previousFirstDay, o.period.previousLastDay)}` : '';
  const delta = (value: number | null, good: 'up' | 'down', unit: '%' | 'pt' = '%', label = vs) => (compare ? <Delta value={value} unit={unit} good={good} label={label} /> : undefined);
  const rateChange = o && o.searches.failedRate !== null && o.searches.previousFailedRate !== null ? Math.round((o.searches.failedRate - o.searches.previousFailedRate) * 10) / 10 : null;

  if (section.error && !o)
    return (
      <div id="overview" className="dash-card">
        <Retry title="Overview" section={section} />
      </div>
    );

  return (
    <div id="overview" className="aa-section aa-stack">
      <div className={`dash-stats aa-stats ${section.loading && o ? 'is-busy' : ''}`} aria-busy={section.loading}>
        {!o ? (
          <KpiSkeletons count={4} />
        ) : platform ? (
          <>
            <Kpi
              title="Total failed searches"
              icon={SearchX}
              tone="danger"
              value={formatCount(o.searches.failed)}
              delta={delta(o.searches.change, 'down')}
              hint={
                <span>
                  {o.searches.total ? `${rateText(o.searches.failedRate)} of ${formatCount(o.searches.total)} searches` : 'no searches in this period'}
                  <MetricHelp label="Failed searches">
                    Searches that, with the filters the shopper used, found no product at all. Each person’s same search counts once a day; bots, sellers and admins aren’t counted.
                  </MetricHelp>
                </span>
              }
            />
            <Kpi
              title="Unique failed queries"
              icon={ListX}
              tone="warning"
              value={formatCount(o.searches.uniqueFailedQueries)}
              delta={delta(o.searches.uniqueFailedQueriesChange, 'down')}
              hint={<span>different searches that found nothing (case and spaces ignored)</span>}
            />
            <Kpi
              title="Total product views"
              icon={Eye}
              tone="info"
              value={formatCount(o.views.total)}
              delta={delta(o.views.change, 'up')}
              hint={<span>{formatCount(o.views.unique)} different visitors</span>}
            />
            <Kpi
              title="Wishlist additions"
              icon={HeartPlus}
              tone="accent"
              value={formatCount(o.wishlists.additions)}
              delta={delta(o.wishlists.change, 'up')}
              hint={
                <span>
                  {formatCount(o.wishlists.activeEntries)} in wishlists right now
                  <MetricHelp label="Wishlist additions">
                    Times products were saved to a wishlist in this period, removals not subtracted. “In wishlists right now” is what customers have saved today, whenever they saved it.
                  </MetricHelp>
                </span>
              }
            />
          </>
        ) : (
          <>
            <Kpi
              title="Related searches"
              icon={Search}
              tone="primary"
              value={formatCount(o.searches.total)}
              hint={
                <span>
                  searches about your products, categories or brands
                  <MetricHelp label="Related searches">
                    Searches by shoppers (with analytics allowed) whose words find your products, or that were filtered by or are about one of your categories or brands. Each person’s same search counts once a day.
                  </MetricHelp>
                </span>
              }
            />
            <Kpi
              title="Failed search rate"
              icon={SearchX}
              tone="danger"
              value={rateText(o.searches.failedRate)}
              delta={delta(rateChange, 'down', 'pt')}
              hint={
                <span>
                  {formatCount(o.searches.failed)} found no products
                  <MetricHelp label="Failed search rate">Failed searches ÷ related searches × 100. A search fails when, with the filters used, it finds no product at all.</MetricHelp>
                </span>
              }
            />
            <Kpi title="Product views" icon={Eye} tone="info" value={formatCount(o.views.total)} delta={delta(o.views.change, 'up')} hint={<span>{formatCount(o.views.unique)} different visitors</span>} />
            <Kpi
              title="In wishlists now"
              icon={Heart}
              tone="accent"
              value={formatCount(o.wishlists.activeEntries)}
              delta={delta(o.wishlists.change, 'up', '%', `additions ${vs}`)}
              hint={
                <span>
                  {formatCount(o.wishlists.additions)} added in this period
                  <MetricHelp label="In wishlists now">How many times your products are in customers’ wishlists right now, whenever they were saved. The change compares additions in this period with the one before.</MetricHelp>
                </span>
              }
            />
          </>
        )}
      </div>
      {!compare && <p className="pd-note">All time: from the first search, view or wishlist event still kept. There is no earlier period to compare with, so no changes are shown.</p>}
      {o && <DiscoveryInsights insights={o.insights} id={`pd-overview-insights-${scope}`} title="What stands out across discovery" />}
    </div>
  );
}
