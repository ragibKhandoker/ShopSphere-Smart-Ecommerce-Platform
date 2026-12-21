import { BadgePercent, Banknote, Info, Lightbulb, Package, Receipt, Tag, TicketPercent, Trophy, Zap } from 'lucide-react';
import { useState } from 'react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, PromotionAnalytics, PromotionFilter, PromotionRow } from '../../../../types/analytics.ts';
import { bucketLabel, formatCount, formatTakaCompact } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { PROMOTION_FILTERS, rateText } from '../../../../utils/performanceAnalytics.ts';
import { formatDayRange, formatPercent } from '../../../../utils/sellerAnalytics.ts';
import ChartCard from '../../../admin/ChartCard.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { Retry, useSection } from '../Section.tsx';
import ExportButton from '../advanced/ExportButton.tsx';
import { Delta, Kpi, KpiSkeletons, PairBars } from './PerformanceCharts.tsx';
import { Choice } from './RankingControls.tsx';

const TYPE_LABELS: Record<string, string> = {
  percentage: 'Percent off',
  fixed: 'Amount off',
  free_shipping: 'Free delivery',
  flash_sale: 'Flash sale',
  seasonal: 'Seasonal',
  festival: 'Festival',
  special: 'Special',
  clearance: 'Clearance',
  custom: 'Campaign',
};
const CATEGORY_LABELS: Record<string, string> = { welcome: 'Welcome coupon', referral: 'Referral reward', promo: 'Promo code' };
const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  disabled: 'Switched off',
  expired: 'Expired',
  scheduled: 'Scheduled',
  draft: 'Draft',
  ended: 'Ended',
  cancelled: 'Cancelled',
  paused: 'Paused',
  unknown: 'Removed',
};

const PROMO = 'var(--cat-1)';
const OTHER = 'var(--cat-other)';
const pts = (a: number | null, b: number | null) => (a !== null && b !== null ? Math.round((a - b) * 10) / 10 : null);

function KindOf({ row }: { row: PromotionRow }) {
  const Icon = row.kind === 'coupon' ? TicketPercent : Zap;
  return (
    <span className="pa-promo">
      <Icon size={16} aria-hidden="true" />
      <span>
        <strong>{row.name}</strong>
        <small>
          {row.kind === 'coupon' ? (row.category ? CATEGORY_LABELS[row.category] ?? 'Coupon' : 'Coupon') : 'Campaign price'} · {TYPE_LABELS[row.type] ?? row.type}
        </small>
      </span>
    </span>
  );
}

// Section E: how much of the shop's business came with a ShopSphere promotion (a coupon or a campaign price), and what
// they took off. Shops can't make coupons on ShopSphere, so every promotion here is ShopSphere's. Free delivery isn't
// counted: delivery is ShopSphere's, not the shop's. No figure here says a promotion caused a sale.
export default function PromotionsSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [type, setType] = useState<PromotionFilter>('all');
  const section = useSection<PromotionAnalytics>(() => sellerAnalyticsApi.promotions(query, type).then((r) => r.analytics), `${queryKey}|${type}`);
  const p = section.data;
  const s = p?.summary;
  const vs = p ? `vs ${formatDayRange(p.period.previousFirstDay, p.period.previousLastDay)}` : '';

  return (
    <div id="promotions" className="aa-section aa-stack">
      <div className="aa-section-head">
        <h3>
          <BadgePercent size={18} aria-hidden="true" /> Promotions
        </h3>
        <div className="aa-head-actions">
          <div className="aa-controls aa-controls--inline">
            <Choice label="Promotion type" value={type} options={PROMOTION_FILTERS} onChange={setType} />
          </div>
          <ExportButton query={query} section="promotions" extra={{ type }} label="promotions" />
        </div>
      </div>

      {section.error && !p ? (
        <div className="dash-card">
          <Retry title="Promotions" section={section} />
        </div>
      ) : (
        <>
          <div className={`dash-stats aa-stats ${section.loading && p ? 'is-busy' : ''}`} aria-busy={section.loading}>
            {!s ? (
              <KpiSkeletons count={4} />
            ) : (
              <>
                <Kpi
                  title="Promotion rate"
                  icon={BadgePercent}
                  tone="primary"
                  value={rateText(s.promoRate)}
                  delta={<Delta value={pts(s.promoRate, s.previousPromoRate)} unit="pt" good="up" label={vs} />}
                  hint={
                    <span>
                      {formatCount(s.promoOrders)} of {formatCount(s.orders)} orders
                      <MetricHelp label="Promotion rate">Your paid orders in which a coupon or a campaign price took something off your items, out of all your paid orders.</MetricHelp>
                    </span>
                  }
                />
                <Kpi
                  title="Sales with a promotion"
                  icon={Banknote}
                  tone="success"
                  value={formatPrice(s.promoRevenue)}
                  hint={<span>{formatPrice(s.otherRevenue)} without one</span>}
                />
                <Kpi
                  title="Discount given"
                  icon={Tag}
                  tone="warning"
                  value={formatPrice(s.discount)}
                  hint={
                    <span>
                      {formatPrice(s.couponDiscount)} coupons · {formatPrice(s.campaignDiscount)} campaign prices
                      <MetricHelp label="Discount given">
                        Coupons: their share on your items. Campaign prices: the regular price less the sale price, for the units customers kept.
                      </MetricHelp>
                    </span>
                  }
                />
                <Kpi title="Average discount" icon={Receipt} tone="info" value={s.averageDiscount === null ? '—' : formatPrice(s.averageDiscount)} hint={<span>per order with a promotion</span>} />
              </>
            )}
          </div>

          {p && !p.summary.orders ? (
            <div className="dash-card">
              <div className="sa-empty">
                <Package size={22} aria-hidden="true" />
                <strong>No paid orders in this period</strong>
                <span>Promotion figures show once paid orders come in.</span>
              </div>
            </div>
          ) : (
            p && (
              <>
                <div className="dash-duo">
                  <ChartCard
                    title="Sales with and without a promotion"
                    subtitle="Your revenue after coupons, in each part of the period."
                    busy={section.loading}
                    figures={
                      <ul className="aa-keys" aria-label="Legend">
                        <li>
                          <i className="aa-key" style={{ background: PROMO }} aria-hidden="true" /> With a promotion
                        </li>
                        <li>
                          <i className="aa-key" style={{ background: OTHER }} aria-hidden="true" /> Without
                        </li>
                      </ul>
                    }
                    table={
                      <table className="dash-table">
                        <thead>
                          <tr>
                            <th scope="col">{p.unit === 'month' ? 'Month' : p.unit === 'week' ? 'Week' : 'Day'}</th>
                            <th scope="col">With a promotion</th>
                            <th scope="col">Without</th>
                            <th scope="col">Discount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...p.trend].reverse().map((t) => (
                            <tr key={t.start}>
                              <th scope="row">{bucketLabel(t.start, t.end, p.unit)}</th>
                              <td>{formatPrice(t.promoRevenue)}</td>
                              <td>{formatPrice(t.otherRevenue)}</td>
                              <td>{formatPrice(t.discount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    }
                  >
                    <PairBars
                      points={p.trend}
                      series={[
                        { key: 'promo', label: 'with a promotion', colour: PROMO, values: p.trend.map((t) => t.promoRevenue) },
                        { key: 'other', label: 'without', colour: OTHER, values: p.trend.map((t) => t.otherRevenue) },
                      ]}
                      unit={p.unit}
                      label="Sales with and without a promotion"
                      tick={formatTakaCompact}
                      format={(n) => formatPrice(n)}
                    />
                  </ChartCard>
                  <section className="dash-card" aria-labelledby="pa-pr-compare">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-pr-compare">Side by side</h3>
                        <p>Orders with a promotion against the rest, this period.</p>
                      </div>
                    </header>
                    <div className="dash-table-wrap">
                      <table className="dash-table pa-versus">
                        <thead>
                          <tr>
                            <th scope="col" />
                            <th scope="col">
                              <i className="aa-key" style={{ background: PROMO }} aria-hidden="true" /> With a promotion
                            </th>
                            <th scope="col">
                              <i className="aa-key" style={{ background: OTHER }} aria-hidden="true" /> Without
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <th scope="row">Orders</th>
                            <td>{formatCount(p.promo.orders)}</td>
                            <td>{formatCount(p.other.orders)}</td>
                          </tr>
                          <tr>
                            <th scope="row">Revenue</th>
                            <td>{formatPrice(p.promo.revenue)}</td>
                            <td>{formatPrice(p.other.revenue)}</td>
                          </tr>
                          <tr>
                            <th scope="row">Units</th>
                            <td>{formatCount(p.promo.units)}</td>
                            <td>{formatCount(p.other.units)}</td>
                          </tr>
                          <tr>
                            <th scope="row">Average order</th>
                            <td>{p.promo.averageOrderValue === null ? '—' : formatPrice(p.promo.averageOrderValue)}</td>
                            <td>{p.other.averageOrderValue === null ? '—' : formatPrice(p.other.averageOrderValue)}</td>
                          </tr>
                          <tr>
                            <th scope="row">Discount</th>
                            <td>{formatPrice(p.promo.discount)}</td>
                            <td>—</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="pa-note">
                      <Info size={14} aria-hidden="true" /> These are orders that used a promotion, not sales it brought in: some of them would have happened anyway.
                    </p>
                  </section>
                </div>

                <section className="dash-card" aria-labelledby="pa-pr-list">
                  <header className="dash-card__head">
                    <div>
                      <h3 id="pa-pr-list">Promotions used on your products</h3>
                      <p>Coupons and campaigns are run by ShopSphere; shops can’t create their own coupons yet. Free delivery isn’t counted, as delivery isn’t yours.</p>
                    </div>
                  </header>
                  {p.promotions.length ? (
                    <div className="dash-table-wrap sa-table-wrap">
                      <table className="dash-table pa-table">
                        <thead>
                          <tr>
                            <th scope="col">Promotion</th>
                            <th scope="col">Status</th>
                            <th scope="col">Orders</th>
                            <th scope="col">Units</th>
                            <th scope="col">Sales</th>
                            <th scope="col">Discount</th>
                            <th scope="col">Avg. order</th>
                            <th scope="col">
                              Share
                              <MetricHelp label="Share of sales">The sales of these orders out of all your sales in the period.</MetricHelp>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {p.promotions.map((row) => (
                            <tr key={row.key}>
                              <th scope="row">
                                <KindOf row={row} />
                              </th>
                              <td>
                                <span className={`pa-status pa-status--${row.status}`}>{STATUS_LABELS[row.status] ?? row.status}</span>
                              </td>
                              <td>{formatCount(row.orders)}</td>
                              <td>{formatCount(row.units)}</td>
                              <td>{formatPrice(row.sales)}</td>
                              <td>{formatPrice(row.discount)}</td>
                              <td>{row.averageOrderValue === null ? '—' : formatPrice(row.averageOrderValue)}</td>
                              <td>{formatPercent(row.share)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="sa-empty">
                      <TicketPercent size={22} aria-hidden="true" />
                      <strong>No promotion was used</strong>
                      <span>No coupon or campaign price took anything off your items in this period.</span>
                    </div>
                  )}
                </section>

                {p.promotions.length > 0 && (
                  <section className="dash-card" aria-labelledby="pa-pr-insights">
                    <header className="dash-card__head">
                      <div>
                        <h3 id="pa-pr-insights">
                          <Lightbulb size={18} aria-hidden="true" /> What stands out
                        </h3>
                      </div>
                    </header>
                    <div className="aa-insights pa-insights">
                      <div className="aa-insight">
                        <TicketPercent size={18} aria-hidden="true" />
                        <span>Used most</span>
                        <strong>{p.insights.mostUsed ?? '—'}</strong>
                      </div>
                      <div className="aa-insight">
                        <Banknote size={18} aria-hidden="true" />
                        <span>Most sales</span>
                        <strong>{p.insights.topRevenue ?? '—'}</strong>
                      </div>
                      <div className="aa-insight">
                        <Tag size={18} aria-hidden="true" />
                        <span>Biggest discount</span>
                        <strong>{p.insights.topDiscount ?? '—'}</strong>
                      </div>
                      <div className="aa-insight">
                        <Receipt size={18} aria-hidden="true" />
                        <span>Highest average order</span>
                        <strong>{p.insights.topAverageOrder ?? '—'}</strong>
                      </div>
                      <div className="aa-insight">
                        <Trophy size={18} aria-hidden="true" />
                        <span>Best product with promotions</span>
                        <strong>{p.insights.bestProduct ?? '—'}</strong>
                      </div>
                    </div>
                  </section>
                )}
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
