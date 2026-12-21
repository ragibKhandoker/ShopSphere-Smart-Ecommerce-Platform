import { Eye, Heart, Search, SearchX } from 'lucide-react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery } from '../../../../types/analytics.ts';
import type { DiscoveryOverview } from '../../../../types/discovery.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { rateText } from '../../../../utils/performanceAnalytics.ts';
import { formatDayRange } from '../../../../utils/sellerAnalytics.ts';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import { Delta, Kpi, KpiSkeletons } from '../performance/PerformanceCharts.tsx';
import DiscoveryInsights from './DiscoveryInsights.tsx';

// Section A: the four headline figures of product discovery, and the findings that stand out most across the page.
export default function DiscoveryOverviewSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const section = useSection<DiscoveryOverview>(() => sellerAnalyticsApi.discoveryOverview(query).then((r) => r.analytics), queryKey);
  const o = section.data;
  const vs = o ? `vs ${formatDayRange(o.period.previousFirstDay, o.period.previousLastDay)}` : '';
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
              delta={<Delta value={rateChange} unit="pt" good="down" label={vs} />}
              hint={
                <span>
                  {formatCount(o.searches.failed)} found no products
                  <MetricHelp label="Failed search rate">Failed searches ÷ related searches × 100. A search fails when, with the filters used, it finds no product at all.</MetricHelp>
                </span>
              }
            />
            <Kpi
              title="Product views"
              icon={Eye}
              tone="info"
              value={formatCount(o.views.total)}
              delta={<Delta value={o.views.change} unit="%" good="up" label={vs} />}
              hint={<span>{formatCount(o.views.unique)} different visitors</span>}
            />
            <Kpi
              title="In wishlists now"
              icon={Heart}
              tone="accent"
              value={formatCount(o.wishlists.activeEntries)}
              delta={<Delta value={o.wishlists.change} unit="%" good="up" label={`additions ${vs}`} />}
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
      {o && <DiscoveryInsights insights={o.insights} id="pd-overview-insights" title="What stands out across discovery" />}
    </div>
  );
}
